package com.aceaccess.desk

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper

/**
 * Servico em primeiro plano que roda enquanto ha uma sessao com o PC.
 *
 * Com o app aberto ele so mantem o aviso "ACE Desk conectado". Quando o app vai
 * pro segundo plano (arm), comeca a contar KEEP_ALIVE_MS: ate la o Android nao
 * congela o app e a conexao continua viva. Voltando antes (disarm), a contagem
 * para. Se o tempo acabar, avisa a pagina pra desconectar e se encerra.
 */
class KeepAliveService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var armed = false
    private val expire = Runnable {
        armed = false
        MainActivity.onKeepAliveExpired()
        stopSelf()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val n = buildNotification()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, n)
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacks(expire)
        if (instance === this) instance = null
        super.onDestroy()
    }

    /** App foi pro segundo plano: conta os minutos. */
    fun arm() {
        handler.removeCallbacks(expire)
        handler.postDelayed(expire, KEEP_ALIVE_MS)
        armed = true
        refreshNotification()
    }

    /** App voltou: para de contar. */
    fun disarm() {
        handler.removeCallbacks(expire)
        if (armed) {
            armed = false
            refreshNotification()
        }
    }

    private fun refreshNotification() {
        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
            .notify(NOTIFICATION_ID, buildNotification())
    }

    private fun buildNotification(): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Conexao com o PC", NotificationManager.IMPORTANCE_LOW)
                    .apply { description = "Mantem o ACE Desk conectado por alguns minutos fora do app" }
            )
        }
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val minutes = KEEP_ALIVE_MS / 60000
        val b = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.presence_online)
            .setContentTitle("ACE Desk conectado")
            .setContentIntent(open)
            .setOngoing(true)
        if (armed) {
            b.setContentText("Fora do app: desconecta sozinho em $minutes min. Toque pra voltar.")
                .setWhen(System.currentTimeMillis() + KEEP_ALIVE_MS)
                .setUsesChronometer(true)
                .setShowWhen(true)
            if (Build.VERSION.SDK_INT >= 24) b.setChronometerCountDown(true)
        } else {
            b.setContentText("Sessao aberta com o PC.").setShowWhen(false)
        }
        return b.build()
    }

    companion object {
        /** Quanto tempo a conexao fica viva fora do app. */
        const val KEEP_ALIVE_MS = 10 * 60 * 1000L
        private const val CHANNEL_ID = "keep_alive"
        private const val NOTIFICATION_ID = 7

        @Volatile
        var instance: KeepAliveService? = null
            private set
    }
}
