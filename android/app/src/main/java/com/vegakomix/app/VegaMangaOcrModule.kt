package com.vegakomix.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapRegionDecoder
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.Rect
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.network.OkHttpClientProvider
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class VegaMangaOcrModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName() = "VegaMangaOcr"

    // Reader prefetches up to three pages at once; two threads made the third
    // page wait for a whole OCR pass before it could even start.
    private val executor = Executors.newFixedThreadPool(4)
    // Tall webtoon strips are split into vertical tiles; recognizing those
    // tiles in parallel keeps a long strip inside the JS timeout budget.
    private val tileExecutor = Executors.newFixedThreadPool(4)

    private val httpClient: OkHttpClient by lazy {
        OkHttpClientProvider.createClient(reactApplicationContext)
            .newBuilder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(6, TimeUnit.SECONDS)
            .followRedirects(true)
            .build()
    }

    private val latinRecognizer: TextRecognizer by lazy {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }
    private val japaneseRecognizer: TextRecognizer by lazy {
        TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build())
    }
    private val koreanRecognizer: TextRecognizer by lazy {
        TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build())
    }
    private val chineseRecognizer: TextRecognizer by lazy {
        TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
    }

    // Set when a recognizer await times out while its task may still be
    // reading the tile bitmap. Such a bitmap must not be recycled early.
    private val ocrTimedOut = ThreadLocal.withInitial { false }

    private data class BoxStyle(
        val bgHex: String,
        val fgHex: String,
        val fontWeight: String
    )

    private data class TileSpec(
        val top: Int,
        val height: Int,
        val targetWidth: Int,
        val targetHeight: Int
    )

    private data class TileOutcome(
        val lines: List<WritableMap>,
        val script: String,
        val hasText: Boolean
    )

    @ReactMethod
    fun recognizeTextAndColors(
        imageSource: String,
        languageHint: String,
        headersMap: ReadableMap?,
        promise: Promise
    ) {
        executor.execute {
            val startMs = System.currentTimeMillis()
            try {
                val bytes = loadImageBytes(imageSource, headersMap)
                if (bytes == null || bytes.isEmpty()) {
                    promise.reject("OCR_EMPTY_IMAGE", "Could not load image bytes for OCR")
                    return@execute
                }

                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                val srcW = bounds.outWidth
                val srcH = bounds.outHeight
                if (srcW <= 0 || srcH <= 0) {
                    promise.reject("OCR_DECODE_FAILED", "Failed to decode bitmap bounds for OCR")
                    return@execute
                }
                if (
                    srcW > MAX_IMAGE_DIMENSION ||
                    srcH > MAX_IMAGE_DIMENSION ||
                    srcW.toLong() * srcH.toLong() > MAX_SOURCE_PIXELS
                ) {
                    promise.reject("OCR_IMAGE_TOO_LARGE", "Image dimensions are too large for OCR")
                    return@execute
                }

                // Normal manga pages are fitted inside 1600px for speed. Very
                // tall webtoon strips keep their full/usable width and are cut
                // into vertical tiles instead of being shrunk to a unreadable
                // sliver (a 800x10000 strip used to become 128px wide).
                val isTallStrip = srcH > srcW * 2.0
                // Low-resolution pages/strips are upscaled for OCR (small
                // manga fonts are often below ML Kit's comfortable glyph
                // height), while large scans are still downscaled to the same
                // memory-safe target as before.
                val scale = if (isTallStrip) {
                    min(MAX_OCR_UPSCALE, MAX_STRIP_WIDTH / srcW.toDouble())
                } else {
                    min(MAX_OCR_UPSCALE, MAX_NORMAL_SIDE / max(srcW, srcH).toDouble())
                }
                val scaledW = max(1, (srcW * scale).roundToInt())
                // Tile in original-pixel space. Using ceil keeps a normal
                // portrait page in a single tile, and distributing the height
                // evenly avoids a tiny 1px trailing tile on tall strips.
                val maxTileOrigH = max(1, ceil(MAX_TILE_SIDE / scale).toInt())
                val tileCount = max(1, ceil(srcH.toDouble() / maxTileOrigH.toDouble()).toInt())
                val tileOrigH = max(1, ceil(srcH.toDouble() / tileCount.toDouble()).toInt())

                val linesArray = Arguments.createArray()
                var scriptUsed = "latin"
                var processedAnyTile = false
                var successfulTiles = 0

                fun hintForScript(script: String): String? = when (script) {
                    "japanese" -> "jpn"
                    "korean" -> "kor"
                    "chinese" -> "chs"
                    "latin" -> "eng"
                    else -> null
                }

                fun recordOutcome(outcome: TileOutcome?) {
                    if (outcome == null) return
                    successfulTiles++
                    if (outcome.hasText || !processedAnyTile) {
                        scriptUsed = outcome.script
                        processedAnyTile = true
                    }
                    for (line in outcome.lines) {
                        linesArray.pushMap(line)
                    }
                }

                fun collectLines(
                    visionText: Text,
                    geometryBitmap: Bitmap,
                    colorBitmap: Bitmap,
                    spec: TileSpec,
                    dst: ArrayList<WritableMap>
                ) {
                    val tw = geometryBitmap.width.toFloat()
                    val th = geometryBitmap.height.toFloat()
                    for (block in visionText.textBlocks) {
                        for (line in block.lines) {
                            val text = line.text.trim()
                            val box = line.boundingBox ?: continue
                            if (text.isEmpty() || box.width() <= 0 || box.height() <= 0) continue

                            val left = max(0, box.left)
                            val top = max(0, box.top)
                            val right = min(geometryBitmap.width, box.right)
                            val bottom = min(geometryBitmap.height, box.bottom)
                            if (right <= left || bottom <= top) continue

                            // Always sample colors from the original tile so an
                            // enhanced grayscale retry still yields true colors.
                            val style = sampleBoxStyle(colorBitmap, Rect(left, top, right, bottom))
                            val isVertical = (bottom - top) > (right - left) * 1.35f

                            // Map from tile-local pixels back to original image pixels.
                            val xRatio = left.toFloat() / tw
                            val yRatio = (spec.top + top.toFloat() * spec.height / th) / srcH.toFloat()
                            val wRatio = (right - left).toFloat() / tw
                            val hRatio = (bottom - top).toFloat() * spec.height / th / srcH.toFloat()

                            val lineMap = Arguments.createMap()
                            lineMap.putString("text", text)
                            lineMap.putInt("x", max(0, (xRatio * srcW).roundToInt()))
                            lineMap.putInt("y", max(0, (yRatio * srcH).roundToInt()))
                            lineMap.putInt("w", max(1, (wRatio * srcW).roundToInt()))
                            lineMap.putInt("h", max(1, (hRatio * srcH).roundToInt()))
                            lineMap.putString("bgColor", style.bgHex)
                            lineMap.putString("textColor", style.fgHex)
                            lineMap.putString("fontWeight", style.fontWeight)
                            lineMap.putBoolean("isVertical", isVertical)
                            dst.add(lineMap)
                        }
                    }
                }

                fun processTile(
                    tileBitmap: Bitmap,
                    spec: TileSpec,
                    hint: String,
                    allowEnhancedRetry: Boolean
                ): TileOutcome? {
                    var tileTimedOut = false
                    try {
                        ocrTimedOut.set(false)
                        val inputImage = InputImage.fromBitmap(tileBitmap, 0)
                        val first = runRecognizerForHint(inputImage, hint)
                        tileTimedOut = ocrTimedOut.get() == true
                        var visionText = first.first
                        var tileScript = first.second
                        val maps = ArrayList<WritableMap>()
                        collectLines(visionText, tileBitmap, tileBitmap, spec, maps)

                        var recognizedChars = 0
                        for (m in maps) {
                            recognizedChars += (m.getString("text") ?: "").trim().length
                        }
                        // Recovery pass for low-contrast / stylized / busy-art
                        // tiles where the first pass found (almost) nothing:
                        // retry on a high-contrast grayscale copy.
                        if (allowEnhancedRetry && !tileTimedOut && recognizedChars < 2) {
                            val enhanced = enhanceForOcr(tileBitmap)
                            if (enhanced != null) {
                                var enhancedTimedOut = false
                                try {
                                    ocrTimedOut.set(false)
                                    val second = runRecognizerForHint(
                                        InputImage.fromBitmap(enhanced, 0),
                                        hint
                                    )
                                    enhancedTimedOut = ocrTimedOut.get() == true
                                    if (second.first.text.isNotBlank()) {
                                        maps.clear()
                                        collectLines(second.first, enhanced, tileBitmap, spec, maps)
                                        tileScript = second.second
                                        visionText = second.first
                                    }
                                } catch (_: Exception) {
                                } finally {
                                    if (!enhancedTimedOut) {
                                        try {
                                            enhanced.recycle()
                                        } catch (_: Exception) {
                                        }
                                    }
                                }
                                ocrTimedOut.set(tileTimedOut)
                            }
                        }

                        return TileOutcome(
                            maps,
                            tileScript,
                            visionText.text.isNotBlank() || maps.isNotEmpty()
                        )
                    } catch (_: OutOfMemoryError) {
                        // Recycle in finally and let other tiles/fallback proceed.
                        return null
                    } catch (_: Exception) {
                        // Skip a failed tile; the page still succeeds if any
                        // other tile was recognized.
                        return null
                    } finally {
                        if (!tileTimedOut) {
                            try {
                                tileBitmap.recycle()
                            } catch (_: Exception) {
                            }
                        }
                        ocrTimedOut.remove()
                    }
                }

                val decoder = try {
                    BitmapRegionDecoder.newInstance(bytes, 0, bytes.size, false)
                } catch (_: Exception) {
                    null
                }

                if (decoder != null) {
                    val regionDecoder = decoder
                    try {
                        val specs = ArrayList<TileSpec>()
                        var top = 0
                        while (top < srcH) {
                            val tileH = min(tileOrigH, srcH - top)
                            val targetTileH = max(1, (tileH * scale).roundToInt())
                            specs.add(TileSpec(top, tileH, scaledW, targetTileH))
                            top += tileH
                        }

                        val decoderLock = Any()
                        fun decodeTile(spec: TileSpec): Bitmap? {
                            val minSampleW = max(1, spec.targetWidth * 3 / 4)
                            val minSampleH = max(1, spec.targetHeight * 3 / 4)
                            var sample = 1
                            while (
                                (srcW / (sample * 2)) >= minSampleW &&
                                (spec.height / (sample * 2)) >= minSampleH
                            ) {
                                sample *= 2
                            }
                            val regionOpts = BitmapFactory.Options().apply {
                                inSampleSize = sample
                                inPreferredConfig = Bitmap.Config.ARGB_8888
                            }
                            var decoded: Bitmap? = null
                            try {
                                decoded = synchronized(decoderLock) {
                                    regionDecoder.decodeRegion(
                                        Rect(0, spec.top, srcW, spec.top + spec.height),
                                        regionOpts
                                    )
                                }
                                if (decoded == null) return null
                                if (decoded.width == spec.targetWidth && decoded.height == spec.targetHeight) {
                                    return decoded
                                }
                                val scaled = Bitmap.createScaledBitmap(
                                    decoded,
                                    spec.targetWidth,
                                    spec.targetHeight,
                                    true
                                )
                                if (scaled !== decoded) decoded.recycle()
                                return scaled
                            } catch (_: OutOfMemoryError) {
                                try {
                                    decoded?.recycle()
                                } catch (_: Exception) {
                                }
                                return null
                            } catch (_: Exception) {
                                try {
                                    decoded?.recycle()
                                } catch (_: Exception) {
                                }
                                return null
                            }
                        }

                        fun recognizeTile(
                            spec: TileSpec,
                            hint: String,
                            allowEnhanced: Boolean
                        ): TileOutcome? {
                            val tileBitmap = decodeTile(spec) ?: return null
                            return processTile(tileBitmap, spec, hint, allowEnhanced)
                        }

                        // Lock the script on the first tile that actually has
                        // text. Blank art/title tiles in a tall webtoon strip
                        // must not trigger several full auto-detection passes
                        // in parallel; once a script is known, the remaining
                        // tiles reuse that single recognizer concurrently.
                        val restSpecs = ArrayList<TileSpec>()
                        var lockedHint: String? = if (
                            languageHint.trim().lowercase() == "auto"
                        ) {
                            null
                        } else {
                            languageHint.trim()
                        }
                        for (spec in specs) {
                            if (lockedHint == null) {
                                val outcome = recognizeTile(spec, "auto", specs.size <= 4)
                                recordOutcome(outcome)
                                if (outcome?.hasText == true) {
                                    lockedHint = hintForScript(outcome.script)
                                }
                            } else {
                                restSpecs.add(spec)
                            }
                        }

                        if (restSpecs.isNotEmpty()) {
                            val hintForRest = lockedHint ?: "auto"
                            val futures = restSpecs.map { spec ->
                                tileExecutor.submit(Callable<TileOutcome?> { recognizeTile(spec, hintForRest, true) })
                            }
                            for (future in futures) {
                                val outcome = try {
                                    future.get()
                                } catch (_: Exception) {
                                    null
                                }
                                recordOutcome(outcome)
                            }
                        }
                    } finally {
                        try {
                            regionDecoder.recycle()
                        } catch (_: Exception) {
                        }
                    }
                } else {
                    // Fallback for formats BitmapRegionDecoder cannot open.
                    val bitmap = decodeBoundedBitmap(bytes, MAX_NORMAL_SIDE.toInt())
                    if (bitmap == null) {
                        promise.reject("OCR_DECODE_FAILED", "Failed to decode bitmap for OCR")
                        return@execute
                    }
                    recordOutcome(
                        processTile(
                            bitmap,
                            TileSpec(0, srcH, bitmap.width, bitmap.height),
                            languageHint,
                            true
                        )
                    )
                }

                if (successfulTiles == 0) {
                    promise.reject("OCR_FAILED", "ML Kit OCR recognizer failed for all tiles")
                    return@execute
                }

                val result = Arguments.createMap()
                result.putInt("width", srcW)
                result.putInt("height", srcH)
                result.putString("scriptUsed", scriptUsed)
                result.putInt("elapsedMs", (System.currentTimeMillis() - startMs).toInt())
                result.putArray("lines", linesArray)
                promise.resolve(result)
            } catch (e: OutOfMemoryError) {
                promise.reject("OCR_OUT_OF_MEMORY", "Not enough memory to recognize page")
            } catch (e: Exception) {
                promise.reject("OCR_ERROR", e.message ?: "ML Kit OCR failed", e)
            }
        }
    }

    @ReactMethod
    fun compressImageForOcr(
        imageSource: String,
        headersMap: ReadableMap?,
        maxBytes: Int,
        promise: Promise
    ) {
        executor.execute {
            var bitmap: Bitmap? = null
            try {
                val bytes = loadImageBytes(imageSource, headersMap)
                if (bytes == null || bytes.isEmpty()) {
                    promise.reject("COMPRESS_EMPTY", "Could not load image bytes")
                    return@execute
                }
                val limit = if (maxBytes > 50_000) maxBytes else 850_000
                // The JS side always sends data:image/jpeg; only pass raw bytes
                // through when they really are a compact JPEG.
                if (bytes.size <= limit && isJpeg(bytes)) {
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                    val out = Arguments.createMap()
                    out.putString("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    out.putInt("width", max(0, bounds.outWidth))
                    out.putInt("height", max(0, bounds.outHeight))
                    promise.resolve(out)
                    return@execute
                }
                bitmap = decodeForSampling(bytes, 6_000_000, 600, 20_000)
                if (bitmap == null) {
                    promise.reject("COMPRESS_DECODE", "Could not decode bitmap")
                    return@execute
                }
                val baos = ByteArrayOutputStream()
                var quality = 85
                bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                while (baos.size() > limit && quality > 30) {
                    baos.reset()
                    quality -= 15
                    bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                }
                val out = Arguments.createMap()
                out.putString("base64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP))
                out.putInt("width", bitmap.width)
                out.putInt("height", bitmap.height)
                promise.resolve(out)
            } catch (e: OutOfMemoryError) {
                promise.reject("COMPRESS_OUT_OF_MEMORY", "Not enough memory to compress image")
            } catch (e: Exception) {
                promise.reject("COMPRESS_ERROR", e.message ?: "Compression failed", e)
            } finally {
                try {
                    bitmap?.recycle()
                } catch (_: Exception) {
                }
            }
        }
    }

    @ReactMethod
    fun sampleBoxColors(
        imageSource: String,
        headersMap: ReadableMap?,
        boxes: ReadableArray,
        promise: Promise
    ) {
        executor.execute {
            var bitmap: Bitmap? = null
            try {
                val bytes = loadImageBytes(imageSource, headersMap)
                if (bytes == null || bytes.isEmpty()) {
                    promise.reject("SAMPLE_EMPTY", "Could not load image bytes")
                    return@execute
                }
                bitmap = decodeForSampling(bytes, 4_000_000, 480, 20_000)
                if (bitmap == null) {
                    promise.reject("SAMPLE_DECODE", "Could not decode bitmap")
                    return@execute
                }
                val bw = bitmap.width
                val bh = bitmap.height
                val result = Arguments.createArray()
                for (i in 0 until boxes.size()) {
                    val boxMap = boxes.getMap(i)
                    val item = Arguments.createMap()
                    if (boxMap != null) {
                        val x = (boxMap.getDouble("xRatio").toFloat() * bw).roundToInt()
                        val y = (boxMap.getDouble("yRatio").toFloat() * bh).roundToInt()
                        val w = (boxMap.getDouble("wRatio").toFloat() * bw).roundToInt()
                        val h = (boxMap.getDouble("hRatio").toFloat() * bh).roundToInt()
                        val rect = Rect(
                            max(0, min(bw - 1, x)),
                            max(0, min(bh - 1, y)),
                            max(1, min(bw, x + max(1, w))),
                            max(1, min(bh, y + max(1, h)))
                        )
                        val style = sampleBoxStyle(bitmap, rect)
                        item.putString("bgColor", style.bgHex)
                        item.putString("textColor", style.fgHex)
                        item.putString("fontWeight", style.fontWeight)
                    }
                    result.pushMap(item)
                }
                promise.resolve(result)
            } catch (e: OutOfMemoryError) {
                promise.reject("SAMPLE_OUT_OF_MEMORY", "Not enough memory to sample colors")
            } catch (e: Exception) {
                promise.reject("SAMPLE_ERROR", e.message ?: "Color sampling failed", e)
            } finally {
                try {
                    bitmap?.recycle()
                } catch (_: Exception) {
                }
            }
        }
    }

    /**
     * High-contrast grayscale copy used as a second OCR attempt when the
     * original tile yields no text (colored bubbles, soft scans, text drawn
     * directly over busy artwork). Standard Android graphics APIs only.
     */
    private fun enhanceForOcr(source: Bitmap): Bitmap? {
        return try {
            val out = Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(out)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
            val gray = ColorMatrix().apply { setSaturation(0f) }
            val contrast = 1.7f
            val shift = -(contrast - 1f) * 128f
            val contrastMatrix = ColorMatrix(
                floatArrayOf(
                    contrast, 0f, 0f, 0f, shift,
                    0f, contrast, 0f, 0f, shift,
                    0f, 0f, contrast, 0f, shift,
                    0f, 0f, 0f, 1f, 0f
                )
            )
            gray.postConcat(contrastMatrix)
            paint.colorFilter = ColorMatrixColorFilter(gray)
            canvas.drawBitmap(source, 0f, 0f, paint)
            out
        } catch (_: OutOfMemoryError) {
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun isJpeg(bytes: ByteArray): Boolean {
        return bytes.size >= 3 &&
            (bytes[0].toInt() and 0xFF) == 0xFF &&
            (bytes[1].toInt() and 0xFF) == 0xD8 &&
            (bytes[2].toInt() and 0xFF) == 0xFF
    }

    private fun startTask(block: () -> Task<Text>): Task<Text>? {
        return try {
            block()
        } catch (_: Exception) {
            null
        }
    }

    private fun awaitTask(task: Task<Text>?, deadlineMs: Long): Text? {
        if (task == null) return null
        val remaining = deadlineMs - System.currentTimeMillis()
        if (remaining <= 0) {
            ocrTimedOut.set(true)
            return null
        }
        return try {
            Tasks.await(task, max(50L, remaining), TimeUnit.MILLISECONDS)
        } catch (_: TimeoutException) {
            ocrTimedOut.set(true)
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun runRecognizerForHint(image: InputImage, hint: String): Pair<Text, String> {
        val h = hint.lowercase().trim()
        val deadline = System.currentTimeMillis() + FIXED_HINT_TIMEOUT_MS
        return when (h) {
            "jpn", "ja", "japanese" -> {
                val res = awaitTask(startTask { japaneseRecognizer.process(image) }, deadline)
                    ?: throw IllegalStateException("Japanese OCR failed or timed out")
                Pair(res, "japanese")
            }
            "kor", "ko", "korean" -> {
                val res = awaitTask(startTask { koreanRecognizer.process(image) }, deadline)
                    ?: throw IllegalStateException("Korean OCR failed or timed out")
                Pair(res, "korean")
            }
            "chs", "cht", "zh", "chinese" -> {
                val res = awaitTask(startTask { chineseRecognizer.process(image) }, deadline)
                    ?: throw IllegalStateException("Chinese OCR failed or timed out")
                Pair(res, "chinese")
            }
            "eng", "en", "spa", "fre", "ger", "por", "ita", "latin" -> {
                val res = awaitTask(startTask { latinRecognizer.process(image) }, deadline)
                    ?: throw IllegalStateException("Latin OCR failed or timed out")
                Pair(res, "latin")
            }
            else -> runAutoRecognizers(image)
        }
    }

    private fun runAutoRecognizers(image: InputImage): Pair<Text, String> {
        // Kana is unambiguous Japanese, so try the Japanese model first: a
        // Japanese page needs only one recognition pass, and we never recycle
        // the tile bitmap while other model tasks are still reading it.
        val jp = awaitTask(
            startTask { japaneseRecognizer.process(image) },
            System.currentTimeMillis() + AUTO_FIRST_PASS_TIMEOUT_MS
        )
        val jpText = jp?.text?.trim().orEmpty()
        val kana = countChars(jpText) { it.code in 0x3040..0x30FF }
        if (jp != null && kana > 0) {
            return Pair(jp, "japanese")
        }

        // No kana: run Korean, Chinese and Latin together under one shared
        // budget. Chinese is included so Han-only manhua pages use the
        // Chinese recognizer instead of Japanese kanji guesses.
        val restDeadline = System.currentTimeMillis() + AUTO_REST_TIMEOUT_MS
        val krTask = startTask { koreanRecognizer.process(image) }
        val zhTask = startTask { chineseRecognizer.process(image) }
        val laTask = startTask { latinRecognizer.process(image) }
        val kr = awaitTask(krTask, restDeadline)
        val zh = awaitTask(zhTask, restDeadline)
        val la = awaitTask(laTask, restDeadline)

        val krText = kr?.text?.trim().orEmpty()
        val hangul = countChars(krText) { it.code in 0xAC00..0xD7AF || it.code in 0x1100..0x11FF }
        val zhText = zh?.text?.trim().orEmpty()
        val jpHan = countChars(jpText) { it.code in 0x4E00..0x9FFF || it.code in 0x3400..0x4DBF }
        val zhHan = countChars(zhText) { it.code in 0x4E00..0x9FFF || it.code in 0x3400..0x4DBF }
        val han = max(jpHan, zhHan)
        val laText = la?.text?.trim().orEmpty()
        val laLatin = countChars(laText) { it in 'A'..'Z' || it in 'a'..'z' }

        // Korean needs real Hangul without being outnumbered by Han
        // characters (guards against a few stray Hangul glyphs from the
        // Korean model on a Chinese/Japanese page).
        if (kr != null && hangul > 0 && (han == 0 || hangul >= han)) {
            return Pair(kr, "korean")
        }

        // Han-only text: prefer the Chinese model when it produced at least
        // as many Han characters as the Japanese model.
        if (zh != null && zhHan > 0 && kana == 0 && zhHan >= jpHan && (la == null || zhHan >= laLatin)) {
            return Pair(zh, "chinese")
        }
        if (jp != null && jpHan > 0 && (la == null || jpHan >= laLatin)) {
            return Pair(jp, "japanese")
        }
        if (zh != null && zhHan > 0 && (la == null || zhHan >= laLatin)) {
            return Pair(zh, "chinese")
        }
        if (la != null && laLatin > 0) {
            return Pair(la, "latin")
        }
        if (la != null && laText.isNotEmpty()) {
            return Pair(la, "latin")
        }
        if (jp != null && jpText.isNotEmpty()) {
            return Pair(jp, "japanese")
        }
        if (zh != null && zhText.isNotEmpty()) {
            return Pair(zh, "chinese")
        }
        if (kr != null && krText.isNotEmpty()) {
            return Pair(kr, "korean")
        }
        // A valid blank/art-only tile: return an empty successful result.
        if (la != null) return Pair(la, "latin")
        if (jp != null) return Pair(jp, "japanese")
        if (zh != null) return Pair(zh, "chinese")
        if (kr != null) return Pair(kr, "korean")
        throw IllegalStateException("ML Kit auto recognizers failed or timed out")
    }

    private fun countChars(text: String, predicate: (Char) -> Boolean): Int {
        var count = 0
        for (ch in text) {
            if (predicate(ch)) count++
        }
        return count
    }

    private fun readBounded(input: InputStream?): ByteArray? {
        if (input == null) return null
        return try {
            input.use { stream ->
                val out = ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                var total = 0L
                while (true) {
                    val count = stream.read(buf)
                    if (count < 0) break
                    total += count
                    if (total > MAX_IMAGE_BYTES) return null
                    out.write(buf, 0, count)
                }
                out.toByteArray()
            }
        } catch (_: OutOfMemoryError) {
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun loadImageBytes(imageSource: String, headersMap: ReadableMap?): ByteArray? {
        if (imageSource.startsWith("data:image")) {
            val commaIdx = imageSource.indexOf(',')
            if (commaIdx > 0) {
                val payload = imageSource.substring(commaIdx + 1)
                // Reject oversized payloads before allocating the decoded buffer.
                if (payload.length.toLong() / 4L * 3L > MAX_IMAGE_BYTES) return null
                return try {
                    Base64.decode(payload, Base64.DEFAULT)
                } catch (_: OutOfMemoryError) {
                    null
                } catch (_: Exception) {
                    null
                }
            }
            return null
        }
        if (imageSource.startsWith("content://")) {
            return try {
                val uri = android.net.Uri.parse(imageSource)
                readBounded(reactApplicationContext.contentResolver.openInputStream(uri))
            } catch (_: OutOfMemoryError) {
                null
            } catch (_: Exception) {
                null
            }
        }
        if (imageSource.startsWith("file://") || imageSource.startsWith("/")) {
            val path = imageSource.removePrefix("file://")
            val file = File(path)
            if (file.exists() && file.canRead() && file.length() in 1..MAX_IMAGE_BYTES) {
                return readBounded(file.inputStream())
            }
            return null
        }

        val reqBuilder = Request.Builder().url(imageSource)
        if (headersMap != null) {
            val iter = headersMap.keySetIterator()
            while (iter.hasNextKey()) {
                val key = iter.nextKey()
                val value = headersMap.getString(key)
                if (!value.isNullOrEmpty()) {
                    reqBuilder.header(key, value)
                }
            }
        }
        return try {
            httpClient.newCall(reqBuilder.build()).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val body = resp.body ?: return null
                val declaredLength = body.contentLength()
                if (declaredLength > MAX_IMAGE_BYTES) return null
                readBounded(body.byteStream())
            }
        } catch (_: OutOfMemoryError) {
            null
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Decode a bitmap for color sampling / legacy cloud OCR. Unlike a plain
     * max-dimension clamp (which turns an 800x10000 webtoon strip into a
     * 128px sliver) this keeps a usable minimum width while bounding memory.
     */
    private fun decodeForSampling(
        bytes: ByteArray,
        maxPixels: Int,
        minWidth: Int,
        maxSide: Int
    ): Bitmap? {
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, boundsOpts)
        val srcW = boundsOpts.outWidth
        val srcH = boundsOpts.outHeight
        if (srcW <= 0 || srcH <= 0) return null
        if (
            srcW > MAX_IMAGE_DIMENSION ||
            srcH > MAX_IMAGE_DIMENSION ||
            srcW.toLong() * srcH.toLong() > MAX_SOURCE_PIXELS
        ) {
            return null
        }

        var sampleSize = 1
        var guard = 0
        while (guard++ < 32) {
            val curW = max(1, srcW / sampleSize)
            val curH = max(1, srcH / sampleSize)
            val pixels = curW.toLong() * curH.toLong()
            val tooBig = pixels > maxPixels.toLong() || max(curW, curH) > maxSide
            if (!tooBig) break
            val nextSample = sampleSize * 2
            val nextW = srcW / nextSample
            if (nextW < minWidth) break
            sampleSize = nextSample
        }

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = max(1, sampleSize)
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        return try {
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
        } catch (_: OutOfMemoryError) {
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun decodeBoundedBitmap(bytes: ByteArray, maxDim: Int): Bitmap? {
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, boundsOpts)
        val srcW = boundsOpts.outWidth
        val srcH = boundsOpts.outHeight
        if (srcW <= 0 || srcH <= 0) return null
        if (
            srcW > MAX_IMAGE_DIMENSION ||
            srcH > MAX_IMAGE_DIMENSION ||
            srcW.toLong() * srcH.toLong() > MAX_SOURCE_PIXELS
        ) {
            return null
        }

        var sampleSize = 1
        var w = srcW
        var h = srcH
        var guard = 0
        while (max(w, h) > maxDim && guard++ < 32) {
            sampleSize *= 2
            w /= 2
            h /= 2
        }

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = max(1, sampleSize)
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        return try {
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
        } catch (_: OutOfMemoryError) {
            null
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Sample a ring of pixels just outside the text box and take the dominant
     * quantised color (mode), which is far less sensitive than a median to a
     * bubble outline or adjacent artwork crossing the ring.
     */
    private fun sampleBoxStyle(bitmap: Bitmap, box: Rect): BoxStyle {
        val bw = bitmap.width
        val bh = bitmap.height
        if (bw <= 0 || bh <= 0) return BoxStyle("#FAF9F6", "#111115", "regular")
        val buckets = HashMap<Int, IntArray>()

        fun addSample(px: Int, py: Int, weight: Int) {
            if (px in 0 until bw && py in 0 until bh) {
                val c = bitmap.getPixel(px, py)
                val r = Color.red(c)
                val g = Color.green(c)
                val b = Color.blue(c)
                val key = ((r shr 4) shl 8) or ((g shr 4) shl 4) or (b shr 4)
                val acc = buckets[key]
                if (acc == null) {
                    buckets[key] = intArrayOf(r * weight, g * weight, b * weight, weight)
                } else {
                    acc[0] += r * weight
                    acc[1] += g * weight
                    acc[2] += b * weight
                    acc[3] += weight
                }
            }
        }

        val offset = max(3, min(bw, bh) / 180)
        val left = max(0, box.left - offset)
        val right = min(bw - 1, box.right + offset)
        val top = max(0, box.top - offset)
        val bottom = min(bh - 1, box.bottom + offset)

        // Ring just outside the line plus a sparse grid inside the line. The
        // inside grid keeps the true bubble background dominant even when a
        // bubble outline or artwork crosses the outside ring.
        val stepOuterX = max(1, (right - left) / 12)
        val stepOuterY = max(1, (bottom - top) / 12)
        var x = left
        while (x <= right) {
            addSample(x, top, 2)
            addSample(x, bottom, 2)
            x += stepOuterX
        }
        var y = top
        while (y <= bottom) {
            addSample(left, y, 2)
            addSample(right, y, 2)
            y += stepOuterY
        }
        val boxW = max(1, box.width())
        val boxH = max(1, box.height())
        val stepInX = max(1, boxW / 16)
        val stepInY = max(1, boxH / 16)
        val inkSamples = ArrayList<Int>()
        var totalInkSamples = 0
        var iy = box.top
        while (iy < box.bottom) {
            var ix = box.left
            while (ix < box.right) {
                addSample(ix, iy, 1)
                if (ix in 0 until bw && iy in 0 until bh) {
                    inkSamples.add(bitmap.getPixel(ix, iy))
                    totalInkSamples++
                }
                ix += stepInX
            }
            iy += stepInY
        }

        var bgR = 250
        var bgG = 249
        var bgB = 246
        if (buckets.isNotEmpty()) {
            var best: IntArray? = null
            for (acc in buckets.values) {
                if (best == null || acc[3] > best[3]) best = acc
            }
            if (best != null && best[3] > 0) {
                bgR = best[0] / best[3]
                bgG = best[1] / best[3]
                bgB = best[2] / best[3]
            }
        }

        val bgHex = String.format("#%02X%02X%02X", bgR, bgG, bgB)

        // Text color: average the pixels far from the background (glyph cores),
        // falling back to high-contrast black/white when no ink is found.
        var fgR = 0
        var fgG = 0
        var fgB = 0
        var fgCount = 0
        var inkTotal = 0
        for (c in inkSamples) {
            val r = Color.red(c)
            val g = Color.green(c)
            val b = Color.blue(c)
            val dist = abs(r - bgR) + abs(g - bgG) + abs(b - bgB)
            if (dist > 150) {
                fgR += r
                fgG += g
                fgB += b
                fgCount++
            }
            if (dist > 120) inkTotal++
        }
        val luminance = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB
        val fallbackFg = if (luminance > 140.0) "#111115" else "#FFFFFF"
        val fgHex = if (fgCount > 0) {
            String.format("#%02X%02X%02X", fgR / fgCount, fgG / fgCount, fgB / fgCount)
        } else {
            fallbackFg
        }

        val coverage = if (totalInkSamples > 0) inkTotal.toDouble() / totalInkSamples else 0.0
        val weight = when {
            coverage >= 0.38 -> "black"
            coverage >= 0.25 -> "bold"
            else -> "regular"
        }

        return BoxStyle(bgHex, fgHex, weight)
    }

    companion object {
        private const val MAX_NORMAL_SIDE = 1600.0
        private const val MAX_OCR_UPSCALE = 2.0
        private const val MAX_STRIP_WIDTH = 1200.0
        private const val MAX_TILE_SIDE = 1600.0
        private const val MAX_IMAGE_DIMENSION = 20000
        private const val MAX_SOURCE_PIXELS = 120_000_000L
        private const val MAX_IMAGE_BYTES = 32L * 1024L * 1024L
        private const val AUTO_FIRST_PASS_TIMEOUT_MS = 4000L
        private const val AUTO_REST_TIMEOUT_MS = 3500L
        private const val FIXED_HINT_TIMEOUT_MS = 7000L
    }
}
