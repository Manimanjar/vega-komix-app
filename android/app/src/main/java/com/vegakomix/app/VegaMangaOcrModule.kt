package com.vegakomix.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Rect
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.facebook.react.modules.network.OkHttpClientProvider
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.min

class VegaMangaOcrModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName() = "VegaMangaOcr"

    private val executor = Executors.newFixedThreadPool(2)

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

    @ReactMethod
    fun recognizeTextAndColors(
        imageSource: String,
        languageHint: String,
        headersMap: ReadableMap?,
        promise: Promise
    ) {
        executor.execute {
            val startMs = System.currentTimeMillis()
            var bitmap: Bitmap? = null
            try {
                val bytes = loadImageBytes(imageSource, headersMap)
                if (bytes == null || bytes.isEmpty()) {
                    promise.reject("OCR_EMPTY_IMAGE", "Could not load image bytes for OCR")
                    return@execute
                }

                bitmap = decodeBoundedBitmap(bytes, 1600)
                if (bitmap == null) {
                    promise.reject("OCR_DECODE_FAILED", "Failed to decode bitmap for OCR")
                    return@execute
                }

                val inputImage = InputImage.fromBitmap(bitmap, 0)
                val (visionText, scriptUsed) = runRecognizerForHint(inputImage, languageHint)

                val result = Arguments.createMap()
                result.putInt("width", bitmap.width)
                result.putInt("height", bitmap.height)
                result.putString("scriptUsed", scriptUsed)
                result.putInt("elapsedMs", (System.currentTimeMillis() - startMs).toInt())

                val linesArray = Arguments.createArray()
                for (block in visionText.textBlocks) {
                    for (line in block.lines) {
                        val text = line.text.trim()
                        val box = line.boundingBox ?: continue
                        if (text.isEmpty() || box.width() <= 0 || box.height() <= 0) continue

                        val (bgHex, fgHex) = sampleColorsForBox(bitmap, box)
                        val isVertical = box.height() > box.width() * 1.35f

                        val lineMap = Arguments.createMap()
                        lineMap.putString("text", text)
                        lineMap.putInt("x", max(0, box.left))
                        lineMap.putInt("y", max(0, box.top))
                        lineMap.putInt("w", min(bitmap.width - max(0, box.left), box.width()))
                        lineMap.putInt("h", min(bitmap.height - max(0, box.top), box.height()))
                        lineMap.putString("bgColor", bgHex)
                        lineMap.putString("textColor", fgHex)
                        lineMap.putBoolean("isVertical", isVertical)
                        linesArray.pushMap(lineMap)
                    }
                }

                result.putArray("lines", linesArray)
                promise.resolve(result)
            } catch (e: Exception) {
                promise.reject("OCR_ERROR", e.message ?: "ML Kit OCR failed", e)
            } finally {
                try {
                    bitmap?.recycle()
                } catch (_: Exception) {
                }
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
                if (bytes.size <= limit) {
                    val b64 = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
                    promise.resolve(b64)
                    return@execute
                }
                bitmap = decodeBoundedBitmap(bytes, 1400)
                if (bitmap == null) {
                    promise.reject("COMPRESS_DECODE", "Could not decode bitmap")
                    return@execute
                }
                val baos = java.io.ByteArrayOutputStream()
                var quality = 85
                bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                while (baos.size() > limit && quality > 35) {
                    baos.reset()
                    quality -= 15
                    bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                }
                val b64 = android.util.Base64.encodeToString(baos.toByteArray(), android.util.Base64.NO_WRAP)
                promise.resolve(b64)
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

    private fun runRecognizerForHint(image: InputImage, hint: String): Pair<Text, String> {
        val h = hint.lowercase().trim()
        return when (h) {
            "jpn", "ja", "japanese" ->
                Pair(Tasks.await(japaneseRecognizer.process(image), 5, TimeUnit.SECONDS), "japanese")
            "kor", "ko", "korean" ->
                Pair(Tasks.await(koreanRecognizer.process(image), 5, TimeUnit.SECONDS), "korean")
            "chs", "cht", "zh", "chinese" ->
                Pair(Tasks.await(chineseRecognizer.process(image), 5, TimeUnit.SECONDS), "chinese")
            "eng", "en", "spa", "fre", "ger", "por", "ita", "latin" ->
                Pair(Tasks.await(latinRecognizer.process(image), 5, TimeUnit.SECONDS), "latin")
            else -> {
                // Auto mode: Japanese recognizer covers Japanese + Latin/English.
                val jpResult = try {
                    Tasks.await(japaneseRecognizer.process(image), 4, TimeUnit.SECONDS)
                } catch (_: Exception) {
                    null
                }
                if (jpResult != null) {
                    val jpText = jpResult.text
                    val hasKanaOrKanji = jpText.any { ch ->
                        val code = ch.code
                        (code in 0x3040..0x30FF) || (code in 0x4E00..0x9FFF)
                    }
                    if (hasKanaOrKanji || jpResult.textBlocks.size >= 2) {
                        return Pair(jpResult, "japanese")
                    }
                }

                // Check Korean in case page is Hangul manhwa with 'auto' hint
                val krResult = try {
                    Tasks.await(koreanRecognizer.process(image), 3, TimeUnit.SECONDS)
                } catch (_: Exception) {
                    null
                }
                if (krResult != null) {
                    val hasHangul = krResult.text.any { it.code in 0xAC00..0xD7AF }
                    if (hasHangul || krResult.text.length > (jpResult?.text?.length ?: 0)) {
                        return Pair(krResult, "korean")
                    }
                }

                // Fallback to Latin if Japanese/Korean models weren't ready or returned nothing
                if (jpResult != null && jpResult.textBlocks.isNotEmpty()) {
                    return Pair(jpResult, "japanese")
                }
                val latinResult = Tasks.await(latinRecognizer.process(image), 4, TimeUnit.SECONDS)
                Pair(latinResult, "latin")
            }
        }
    }

    private fun loadImageBytes(imageSource: String, headersMap: ReadableMap?): ByteArray? {
        if (imageSource.startsWith("data:image")) {
            val commaIdx = imageSource.indexOf(',')
            if (commaIdx > 0) {
                return android.util.Base64.decode(imageSource.substring(commaIdx + 1), android.util.Base64.DEFAULT)
            }
            return null
        }
        if (imageSource.startsWith("content://")) {
            val uri = android.net.Uri.parse(imageSource)
            return reactApplicationContext.contentResolver.openInputStream(uri)?.use { it.readBytes() }
        }
        if (imageSource.startsWith("file://") || imageSource.startsWith("/")) {
            val path = imageSource.removePrefix("file://")
            val file = File(path)
            if (file.exists() && file.canRead()) {
                return file.readBytes()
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
        httpClient.newCall(reqBuilder.build()).execute().use { resp ->
            if (!resp.isSuccessful) return null
            return resp.body?.bytes()
        }
    }

    private fun decodeBoundedBitmap(bytes: ByteArray, maxDim: Int): Bitmap? {
        val boundsOpts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, boundsOpts)
        if (boundsOpts.outWidth <= 0 || boundsOpts.outHeight <= 0) return null

        var sampleSize = 1
        var w = boundsOpts.outWidth
        var h = boundsOpts.outHeight
        while (max(w, h) > maxDim) {
            sampleSize *= 2
            w /= 2
            h /= 2
        }

        val decodeOpts = BitmapFactory.Options().apply {
            inSampleSize = max(1, sampleSize)
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)
    }

    /**
     * Sample a ring of pixels 2-4px outside the text bounding box to match the
     * bubble/panel background color and choose a high-contrast ink color.
     */
    private fun sampleColorsForBox(bitmap: Bitmap, box: Rect): Pair<String, String> {
        val bw = bitmap.width
        val bh = bitmap.height
        val rList = ArrayList<Int>(48)
        val gList = ArrayList<Int>(48)
        val bList = ArrayList<Int>(48)

        fun addSample(px: Int, py: Int) {
            if (px in 0 until bw && py in 0 until bh) {
                val c = bitmap.getPixel(px, py)
                rList.add(Color.red(c))
                gList.add(Color.green(c))
                bList.add(Color.blue(c))
            }
        }

        val offset = 3
        val left = max(0, box.left - offset)
        val right = min(bw - 1, box.right + offset)
        val top = max(0, box.top - offset)
        val bottom = min(bh - 1, box.bottom + offset)

        val stepX = max(1, (right - left) / 10)
        val stepY = max(1, (bottom - top) / 10)

        var x = left
        while (x <= right) {
            addSample(x, top)
            addSample(x, bottom)
            x += stepX
        }
        var y = top
        while (y <= bottom) {
            addSample(left, y)
            addSample(right, y)
            y += stepY
        }

        if (rList.isEmpty()) {
            return Pair("#FAF9F6", "#111115")
        }

        rList.sort()
        gList.sort()
        bList.sort()
        val mid = rList.size / 2
        val medR = rList[mid]
        val medG = gList[mid]
        val medB = bList[mid]

        val bgHex = String.format("#%02X%02X%02X", medR, medG, medB)
        val luminance = 0.299 * medR + 0.587 * medG + 0.114 * medB
        val fgHex = if (luminance > 140.0) "#111115" else "#FFFFFF"
        return Pair(bgHex, fgHex)
    }
}
