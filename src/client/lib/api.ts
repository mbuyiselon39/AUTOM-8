import { auth } from './firebase'

async function getIdToken(): Promise<string> {
    const user = auth.currentUser
    if (!user) {
        throw new Error('Authentication required. Please sign in again.')
    }
    return user.getIdToken()
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await getIdToken()
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)
    if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json')
    }

    const res = await fetch(path, { ...init, headers })
    const text = await res.text()
    let data: unknown = null
    if (text) {
        try {
            data = JSON.parse(text)
        } catch {
            data = { error: text }
        }
    }

    if (!res.ok) {
        const errObj = data as { error?: string } | null
        throw new Error(errObj?.error || `Request failed (${res.status})`)
    }

    return data as T
}

export async function apiUploadWithProgress<T>(path: string, formData: FormData, onProgress?: (percent: number) => void): Promise<T> {
    const token = await getIdToken()
    return new Promise<T>((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('POST', path)
        xhr.setRequestHeader('Authorization', `Bearer ${token}`)

        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && onProgress) {
                const pct = Math.min(95, Math.round((event.loaded / event.total) * 100))
                onProgress(pct)
            }
        }

        xhr.onload = () => {
            try {
                const parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {}
                if (xhr.status >= 200 && xhr.status < 300) {
                    onProgress?.(100)
                    resolve(parsed as T)
                } else {
                    reject(new Error(parsed?.error || `Upload failed (${xhr.status})`))
                }
            } catch {
                reject(new Error(`Upload failed (${xhr.status})`))
            }
        }

        xhr.onerror = () => reject(new Error('Network error during upload.'))
        xhr.send(formData)
    })
}

export async function apiDownloadFile(path: string, fallbackFileName: string): Promise<void> {
    const token = await getIdToken()
    const res = await fetch(path, {
        headers: { Authorization: `Bearer ${token}` }
    })
    if (!res.ok) {
        const errText = await res.text()
        throw new Error(errText || `Download failed (${res.status})`)
    }
    const blob = await res.blob()
    const disposition = res.headers.get('Content-Disposition') || ''
    const match = /filename="([^"]+)"/.exec(disposition)
    const fileName = match?.[1] || fallbackFileName

    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

export async function apiFetchBytes(path: string): Promise<Uint8Array> {
    const token = await getIdToken()
    const res = await fetch(path, {
        headers: { Authorization: `Bearer ${token}` }
    })
    if (!res.ok) {
        const errText = await res.text()
        throw new Error(errText || `Failed to load file (${res.status})`)
    }
    const buf = await res.arrayBuffer()
    return new Uint8Array(buf)
}
