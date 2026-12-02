import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai'

const GEMINI_TEXT_MODEL = 'gemini-4-hydrogen'
const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2'
export const EMBEDDING_DIMENSIONS = 768

let cachedAi: GoogleGenAI | null = null

export function getGeminiClient(): GoogleGenAI {
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) {
        throw new Error('GEMINI_API_KEY is not configured in the server environment.')
    }
    if (!cachedAi) {
        cachedAi = new GoogleGenAI({
            apiKey,
            httpOptions: {
                headers: {
                    'User-Agent': 'aistudio-build'
                }
            }
        })
    }
    return cachedAi
}

export async function generateStructuredJson<T>(params: {
    systemInstruction: string
    prompt: string
    responseSchema: Record<string, unknown>
    thinkingLevel?: ThinkingLevel
}): Promise<T> {
    const ai = getGeminiClient()
    const response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: params.prompt,
        config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema as never,
            ...(params.thinkingLevel ? { thinkingConfig: { thinkingLevel: params.thinkingLevel } } : {})
        }
    })

    const text = (response.text ?? '').trim()
    if (!text) {
        throw new Error('AI model returned an empty response.')
    }
    return JSON.parse(text) as T
}

export async function generateTextContent(params: {
    systemInstruction: string
    prompt: string
    thinkingLevel?: ThinkingLevel
}): Promise<string> {
    const ai = getGeminiClient()
    const response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: params.prompt,
        config: {
            systemInstruction: params.systemInstruction,
            ...(params.thinkingLevel ? { thinkingConfig: { thinkingLevel: params.thinkingLevel } } : {})
        }
    })
    return (response.text ?? '').trim()
}

export async function ocrDocumentWithGemini(params: { buffer: Buffer; mimeType: string; fileName: string }): Promise<{
    pages: Array<{
        pageNumber: number
        text: string
        headings: string[]
        tables: Array<{ rows: string[][] }>
        checkboxes: Array<{ label: string; checked: boolean }>
    }>
}> {
    const ai = getGeminiClient()
    const base64Data = params.buffer.toString('base64')

    const response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: {
            parts: [
                {
                    inlineData: {
                        mimeType: params.mimeType,
                        data: base64Data
                    }
                },
                {
                    text: `Perform layout-aware OCR on "${params.fileName}". Preserve page order, headings, tables, checkboxes (checked/unchecked), and form fields. Return structured JSON.`
                }
            ]
        },
        config: {
            systemInstruction:
                'You are a precision tender document OCR engine. Extract all visible text, tables, headings, and checkboxes accurately without fabricating missing text.',
            responseMimeType: 'application/json',
            responseSchema: {
                type: Type.OBJECT,
                properties: {
                    pages: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                pageNumber: { type: Type.INTEGER },
                                text: { type: Type.STRING },
                                headings: { type: Type.ARRAY, items: { type: Type.STRING } },
                                tables: {
                                    type: Type.ARRAY,
                                    items: {
                                        type: Type.OBJECT,
                                        properties: {
                                            rows: {
                                                type: Type.ARRAY,
                                                items: { type: Type.ARRAY, items: { type: Type.STRING } }
                                            }
                                        }
                                    }
                                },
                                checkboxes: {
                                    type: Type.ARRAY,
                                    items: {
                                        type: Type.OBJECT,
                                        properties: {
                                            label: { type: Type.STRING },
                                            checked: { type: Type.BOOLEAN }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    })

    const text = (response.text ?? '').trim()
    if (!text) {
        throw new Error('OCR model returned an empty response.')
    }
    return JSON.parse(text)
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return []
    const ai = getGeminiClient()
    const embeddings: number[][] = []

    // Process in small batches for predictable memory and latency
    const batchSize = 8
    for (let i = 0; i < texts.length; i += batchSize) {
        const slice = texts.slice(i, i + batchSize)
        const result = await ai.models.embedContent({
            model: GEMINI_EMBEDDING_MODEL,
            contents: slice,
            config: {
                outputDimensionality: EMBEDDING_DIMENSIONS
            }
        })
        const vectors = result.embeddings ?? []
        for (const vec of vectors) {
            if (vec.values && vec.values.length > 0) {
                embeddings.push(vec.values)
            }
        }
    }

    return embeddings
}

export { GEMINI_TEXT_MODEL, ThinkingLevel, Type }
