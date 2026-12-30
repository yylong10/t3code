package expo.modules.t3tailnet

import android.util.Log
import com.t3tools.tailnet.androidbridge.Androidbridge
import com.t3tools.tailnet.androidbridge.Node
import com.t3tools.tailnet.androidbridge.Preview
import com.t3tools.tailnet.androidbridge.WebSocket
import expo.modules.kotlin.functions.Coroutine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import go.Seq
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

class T3TailnetModule : Module() {
  private val lock = Any()
  private var node: Node? = null
  private val previews = mutableMapOf<String, Preview>()
  private val sockets = mutableMapOf<Int, WebSocket>()
  private val nextSocket = AtomicInteger()
  private val readers = Executors.newFixedThreadPool(4)

  override fun definition() = ModuleDefinition {
    Name("T3Tailnet")
    Function("isAvailable") { true }

    AsyncFunction("start") { host: String ->
      synchronized(lock) {
        if (node != null) return@synchronized
        try {
          val context = requireNotNull(appContext.reactContext ?: appContext.currentActivity)
          val directory = File(context.noBackupFilesDir, "t3-tailnet")
          check(directory.isDirectory || directory.mkdirs()) { "Cannot create private tailnet state" }
          Seq.setContext(context.applicationContext)
          node = Androidbridge.start(directory.absolutePath, host)
          Log.i("T3Tailnet", "Native node started")
        } catch (failure: Throwable) {
          val message = failure.message.orEmpty()
          val reason = when {
            message.contains("log upload") -> "build-flags"
            message.contains("permission denied", ignoreCase = true) -> "permission"
            message.contains("already", ignoreCase = true) -> "already-started"
            message.contains("absolute state directory") -> "invalid-configuration"
            else -> failure.javaClass.simpleName
          }
          Log.w("T3Tailnet", "Native start failed: $reason")
          throw failure
        }
      }
    }

    AsyncFunction("authorizationUrl") {
      currentNode().authorizationURL()
    }

    AsyncFunction("requestJson").Coroutine { method: String, path: String, body: String, auth: String, dpop: String, contentType: String, orchestrationProtocol: String ->
      val response = try {
        withContext(Dispatchers.IO) {
          currentNode().requestJSON(method, path, body, auth, dpop, contentType, orchestrationProtocol)
        }
      } catch (failure: Exception) {
        val message = failure.message.orEmpty()
        val reason = when {
          message.contains("certificate", ignoreCase = true) -> "certificate"
          message.contains("TLS", ignoreCase = true) -> "tls"
          message.contains("no such host", ignoreCase = true) -> "dns"
          message.contains("deadline", ignoreCase = true) -> "deadline"
          message.contains("refused", ignoreCase = true) -> "refused"
          else -> failure.javaClass.simpleName
        }
        Log.w("T3Tailnet", "Tailnet HTTP failed: $reason")
        error("Tailscale request failed")
      }
      mapOf("status" to response.status, "body" to response.body, "dpopNonce" to response.getDPoPNonce())
    }

    AsyncFunction("openPreview") { path: String ->
      val owner = currentNode()
      synchronized(lock) {
        check(node === owner) { "Tailscale disconnected" }
        check(previews.size < 24) { "Too many active previews" }
        val preview = owner.openPreview(path)
        preview.url().also { previews[it] = preview }
      }
    }

    AsyncFunction("closePreview") { url: String ->
      synchronized(lock) { previews.remove(url) }?.close()
      Unit
    }

    AsyncFunction("openSocket").Coroutine { path: String, auth: String ->
      val owner = currentNode()
      val socket = try {
        withContext(Dispatchers.IO) { owner.openWebSocket(path, auth) }
      } catch (_: Exception) {
        error("Tailscale WebSocket connection failed")
      }
      synchronized(lock) {
        if (node !== owner) {
          socket.close()
          error("Tailscale disconnected")
        }
        if (sockets.size >= 4) {
          socket.close()
          error("Too many active Tailscale sockets")
        }
        nextSocket.incrementAndGet().also { sockets[it] = socket }
      }
    }

    AsyncFunction("readSocket") { id: Int, promise: Promise ->
      val connection = socket(id)
      readers.execute {
        try {
          val frame = connection.readFrame()
          promise.resolve(if (frame.getIsBinary()) {
            mapOf("data" to frame.getBinary())
          } else {
            mapOf("text" to frame.getText())
          })
        } catch (_: Exception) {
          promise.reject("ERR_TAILNET_READ", "Tailscale socket closed", null)
        }
      }
    }
    AsyncFunction("writeSocket") { id: Int, text: String -> socket(id).write(text) }
    AsyncFunction("writeSocketBinary") { id: Int, data: ByteArray -> socket(id).writeBinary(data) }
    AsyncFunction("closeSocket") { id: Int ->
      synchronized(lock) { sockets.remove(id) }?.close()
      Unit
    }
    AsyncFunction("stop") { stop() }
    OnDestroy {
      try { stop() } finally { readers.shutdownNow() }
    }
  }

  private fun currentNode(): Node = synchronized(lock) {
    checkNotNull(node) { "Tailscale is not started" }
  }

  private fun socket(id: Int): WebSocket = synchronized(lock) {
    checkNotNull(sockets[id]) { "Tailscale socket is closed" }
  }

  private fun stop() {
    synchronized(lock) {
      val owner = node
      node = null
      sockets.values.forEach { socket -> runCatching { socket.close() } }
      sockets.clear()
      previews.values.forEach { preview -> runCatching { preview.close() } }
      previews.clear()
      owner?.close()
    }
  }
}
