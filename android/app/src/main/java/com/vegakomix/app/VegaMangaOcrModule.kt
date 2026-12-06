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
        OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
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
            var bitmap: Bitmap? = null
            try {
                val bytes = loadImageBytes(imageSource, headersMap)
                if (bytes == null || bytes.isEmpty()) {
                    promise.reject("OCR_EMPTY_IMAGE", "Could not load image bytes for OCR")
                    return@execute
                }

                bitmap = decodeBoundedBitmap(bytes, 1800)
                if (bitmap == null) {
                    promise.reject("OCR_DECODE_FAILED", "Failed to decode bitmap for OCR")
                    return@execute
                }

                val inputImage = InputImage.fromBitmap(bitmap, 0)
                val visionText = runRecognizerForHint(inputImage, languageHint)

                val result = Arguments.createMap()
                result.putInt("width", bitmap.width)
                result.putInt("height", bitmap.height)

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

    private fun runRecognizerForHint(image: InputImage, hint: String): Text {
        val h = hint.lowercase().trim()
        return when (h) {
            "jpn", "ja", "japanese" -> Tasks.await(japaneseRecognizer.process(image), 8, TimeUnit.SECONDS)
            "kor", "ko", "korean" -> Tasks.await(koreanRecognizer.process(image), 8, TimeUnit.SECONDS)
            "chs", "cht", "zh", "chinese" -> Tasks.await(chineseRecognizer.process(image), 8, TimeUnit.SECONDS)
            "eng", "en", "spa", "fre", "ger", "por", "ita", "latin" ->
                Tasks.await(latinRecognizer.process(image), 8, TimeUnit.SECONDS)
            else -> {
                // Auto mode: Japanese recognizer covers Japanese + Latin/English.
                val jpResult = Tasks.await(japaneseRecognizer.process(image), 8, TimeUnit.SECONDS)
                val jpText = jpResult.text
                val hasKanaOrKanji = jpText.any { ch ->
                    val code = ch.code
                    (code in 0x3040..0x30FF) || (code in 0x4E00..0x9FFF)
                }
                if (hasKanaOrKanji || jpResult.textBlocks.size >= 2) {
                    jpResult
                } else {
                    // Check Korean in case page is Hangul manhwa with 'auto' hint
                    val krResult = Tasks.await(koreanRecognizer.process(image), 8, TimeUnit.SECONDS)
                    val hasHangul = krResult.text.any { it.code in 0xAC00..0xD7AF }
                    if (hasHangul || krResult.text.length > jpText.length) krResult else jpResult
                }
            }
        }
    }

    private fun loadImageBytes(imageSource: String, headersMap: ReadableMap?): ByteArray? {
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
