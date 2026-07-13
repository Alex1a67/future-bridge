import { NextResponse } from 'next/server'
import nodemailer from 'nodemailer'

// Route ini jalan di SERVER, jadi kredensial Gmail aman di sini.
// Ambil dari .env.local — JANGAN taruh GMAIL_APP_PASSWORD di kode client.
//
// Setup:
// 1. Pakai akun Gmail terpisah buat "pengirim" (bukan Gmail pribadi utama kamu).
// 2. Aktifkan 2-Step Verification di akun itu, lalu buat App Password di:
//    https://myaccount.google.com/apppasswords
// 3. Isi GMAIL_USER (alamat gmail pengirim) & GMAIL_APP_PASSWORD (16 digit app password)
//    di .env.local (dev) atau Environment Variables project di Vercel (production).

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_IMAGE_BYTES = 8 * 1024 * 1024 // 8MB guard

// Very simple in-memory rate limit per server instance: max 5 kirim / menit / email.
// Ini bukan pengganti rate limiting proper (mis. lewat Upstash/Redis) untuk trafik besar,
// tapi cukup untuk mencegah klik-spam yang tidak disengaja dari satu pengguna.
const recentSends = new Map<string, number[]>()
function isRateLimited(key: string) {
    const now = Date.now()
    const windowMs = 60_000
    const arr = (recentSends.get(key) ?? []).filter(t => now - t < windowMs)
    arr.push(now)
    recentSends.set(key, arr)
    return arr.length > 5
}

export async function POST(req: Request) {
    try {
        const gmailUser = process.env.GMAIL_USER
        const gmailPass = process.env.GMAIL_APP_PASSWORD
        if (!gmailUser || !gmailPass) {
            return NextResponse.json(
                { error: 'GMAIL_USER / GMAIL_APP_PASSWORD belum diset di server (.env.local)' },
                { status: 500 }
            )
        }

        const body = await req.json()
        const { email, image, name, title } = body as {
            email?: string
            image?: string
            name?: string
            title?: string
        }

        if (!email || !EMAIL_REGEX.test(email)) {
            return NextResponse.json({ error: 'Alamat email tidak valid' }, { status: 400 })
        }

        if (isRateLimited(email)) {
            return NextResponse.json(
                { error: 'Terlalu banyak percobaan kirim. Coba lagi sebentar lagi.' },
                { status: 429 }
            )
        }

        if (!image || typeof image !== 'string' || !image.startsWith('data:image/')) {
            return NextResponse.json({ error: 'Data gambar tidak valid' }, { status: 400 })
        }

        const match = image.match(/^data:(image\/(png|jpeg));base64,(.+)$/)
        if (!match) {
            return NextResponse.json({ error: 'Format gambar tidak didukung' }, { status: 400 })
        }
        const [, mimeType, , base64Data] = match
        const buffer = Buffer.from(base64Data, 'base64')

        if (buffer.length > MAX_IMAGE_BYTES) {
            return NextResponse.json({ error: 'Ukuran gambar terlalu besar' }, { status: 413 })
        }

        const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: { user: gmailUser, pass: gmailPass },
        })

        const safeName = (name ?? 'Karaktermu').toString().slice(0, 60)
        const safeTitle = (title ?? '').toString().slice(0, 80)

        await transporter.sendMail({
            from: `"FutureBridge" <${gmailUser}>`,
            to: email,
            subject: `Hasil Tes Karaktermu — ${safeName}${safeTitle ? ` (${safeTitle})` : ''}`,
            text:
                `Halo!\n\nIni hasil tes minat & bakat kamu dari FutureBridge: ${safeName} ${safeTitle ? `- ${safeTitle}` : ''}.\n` +
                `Lihat lampiran gambar untuk screenshot lengkap hasilnya.\n\n` +
                `Kalau email ini nyasar ke folder Spam/Promosi, tandai sebagai "Bukan Spam" ya biar hasil tes berikutnya masuk ke Inbox.\n\n` +
                `— FutureBridge`,
            attachments: [
                {
                    filename: `hasil-futurebridge.${mimeType === 'image/png' ? 'png' : 'jpg'}`,
                    content: buffer,
                    contentType: mimeType,
                },
            ],
        })

        return NextResponse.json({ ok: true })
    } catch (err) {
        console.error('Error di /api/send-result-email:', err)
        return NextResponse.json({ error: 'Gagal mengirim email' }, { status: 500 })
    }
}
