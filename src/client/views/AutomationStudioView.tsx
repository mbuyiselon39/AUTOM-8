import { useCallback, useEffect, useRef, useState } from 'react'
import { Agentflow, type AgentFlowInstance, type ExecutionStatus, type FlowData } from '@flowiseai/agentflow'
import { FileCheck2, Play, Plus, Save, Sparkles, Terminal, Trash2, Wand2, X } from 'lucide-react'
import { apiRequest } from '../lib/api'
import { auth } from '../lib/firebase'
import type { ChatflowRecord, TenderCommandResult, TenderListItem, TenderTemplateRecord } from '../types'

interface AutomationStudioViewProps {
    tenders?: TenderListItem[]
}

const QUICK_TENDER_PROMPTS = [
    {
        label: 'Audit SBD & Red Flags',
        prompt: 'Audit mandatory requirements, SBD 1/4/6.1 returnables, and expiring Vault certificates for disqualification risks.'
    },
    {
        label: 'Bid / No-Bid Fit',
        prompt: 'Evaluate whether we should bid based on CIDB grading, B-BBEE level, Vault completeness, and pricing margin health.'
    },
    {
        label: 'Draft Technical Approach',
        prompt: 'Draft a scoring-aligned Technical Approach & Methodology strictly from our verified Knowledge Vault projects and CVs.'
    },
    {
        label: 'Pre-Submission Check',
        prompt: 'List every missing or unapproved returnable field and document blocker preventing final tender submission.'
    }
]

export function AutomationStudioView({ tenders: propTenders }: AutomationStudioViewProps) {
    const agentflowRef = useRef<AgentFlowInstance>(null)
    const [flows, setFlows] = useState<ChatflowRecord[]>([])
    const [templates, setTemplates] = useState<TenderTemplateRecord[]>([])
    const [tenderOptions, setTenderOptions] = useState<TenderListItem[]>(propTenders || [])
    const [selectedTenderId, setSelectedTenderId] = useState<string>('')
    const [activeFlowId, setActiveFlowId] = useState<string>('')
    const [flowName, setFlowName] = useState<string>('SBD Compliance & Disqualification Auditor')
    const [loadedFlowData, setLoadedFlowData] = useState<FlowData | undefined>(undefined)
    const [canvasKey, setCanvasKey] = useState(0)
    const [idToken, setIdToken] = useState<string>('')
    const idTokenRef = useRef<string>('')
    const [saving, setSaving] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    // Natural-language Tender Command & Flow Generator state
    const [commandInput, setCommandInput] = useState('')
    const [executingCommand, setExecutingCommand] = useState(false)
    const [buildingFlow, setBuildingFlow] = useState(false)
    const [commandResult, setCommandResult] = useState<TenderCommandResult | null>(null)

    // Test run drawer state
    const [showRunModal, setShowRunModal] = useState(false)
    const [promptInput, setPromptInput] = useState('')
    const [running, setRunning] = useState(false)
    const [runOutput, setRunOutput] = useState('')

    useEffect(() => {
        if (propTenders && propTenders.length > 0) {
            setTenderOptions(propTenders)
            setSelectedTenderId((prev) => prev || String(propTenders[0].id))
        }
    }, [propTenders])

    const loadStudioData = useCallback(async () => {
        try {
            const user = auth.currentUser
            if (user) {
                const tok = await user.getIdToken()
                setIdToken(tok)
                idTokenRef.current = tok
            }

            const [list, tplList, fetchedTenders] = await Promise.all([
                apiRequest<ChatflowRecord[]>('/api/v1/chatflows'),
                apiRequest<TenderTemplateRecord[]>('/api/v1/tender-templates').catch(() => []),
                propTenders ? Promise.resolve(propTenders) : apiRequest<TenderListItem[]>('/api/autom8/tenders').catch(() => [])
            ])

            setFlows(list)
            setTemplates(tplList)
            if (fetchedTenders.length > 0) {
                setTenderOptions(fetchedTenders)
                setSelectedTenderId((prev) => prev || String(fetchedTenders[0].id))
            }

            if (list.length > 0 && !activeFlowId) {
                const first = list[0]
                setActiveFlowId(first.id)
                setFlowName(first.name)
                try {
                    setLoadedFlowData(JSON.parse(first.flowData) as FlowData)
                    setCanvasKey((k) => k + 1)
                } catch {
                    setLoadedFlowData(undefined)
                }
            } else if (list.length === 0 && tplList.length > 0 && !activeFlowId) {
                const starter = tplList[0]
                setFlowName(starter.name)
                setLoadedFlowData(starter.flowData as FlowData)
                setPromptInput(starter.samplePrompt)
                setCanvasKey((k) => k + 1)
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load Tender Automation Studio.')
        }
    }, [activeFlowId, propTenders])

    useEffect(() => {
        void loadStudioData()
    }, [loadStudioData])

    const handleSelectFlow = (id: string) => {
        const found = flows.find((f) => f.id === id)
        if (!found) return
        setActiveFlowId(found.id)
        setFlowName(found.name)
        try {
            setLoadedFlowData(JSON.parse(found.flowData) as FlowData)
        } catch {
            setLoadedFlowData(undefined)
        }
        setCanvasKey((k) => k + 1)
    }

    const handleLoadTemplate = (tpl: TenderTemplateRecord) => {
        setActiveFlowId('')
        setFlowName(tpl.name)
        setLoadedFlowData(tpl.flowData as FlowData)
        setPromptInput(tpl.samplePrompt)
        setCommandInput(tpl.samplePrompt)
        setCanvasKey((k) => k + 1)
        setNotice(`Loaded "${tpl.name}" template onto canvas — click Save Flow to store or Run it directly.`)
    }

    const handleNewFlow = () => {
        setActiveFlowId('')
        setFlowName('Custom Tender Compliance Flow')
        setLoadedFlowData(undefined)
        setCanvasKey((k) => k + 1)
    }

    const handleSave = async (flowArg?: FlowData) => {
        const flow = flowArg || agentflowRef.current?.getFlow()
        if (!flow) return
        setSaving(true)
        setError(null)
        setNotice(null)

        try {
            const payload = {
                name: flowName.trim() || 'Untitled Tender Workflow',
                type: 'AGENTFLOW',
                flowData: JSON.stringify({
                    nodes: flow.nodes,
                    edges: flow.edges,
                    viewport: flow.viewport
                })
            }

            if (activeFlowId) {
                const updated = await apiRequest<ChatflowRecord>(`/api/v1/chatflows/${activeFlowId}`, {
                    method: 'PUT',
                    body: JSON.stringify(payload)
                })
                setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
                setNotice(`Saved tender workflow "${updated.name}".`)
            } else {
                const created = await apiRequest<ChatflowRecord>('/api/v1/chatflows', {
                    method: 'POST',
                    body: JSON.stringify(payload)
                })
                setFlows((prev) => [created, ...prev])
                setActiveFlowId(created.id)
                setNotice(`Created tender workflow "${created.name}".`)
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save workflow.')
        } finally {
            setSaving(false)
        }
    }

    const handleDelete = async () => {
        if (!activeFlowId) return
        try {
            await apiRequest(`/api/v1/chatflows/${activeFlowId}`, { method: 'DELETE' })
            const remaining = flows.filter((f) => f.id !== activeFlowId)
            setFlows(remaining)
            if (remaining[0]) {
                handleSelectFlow(remaining[0].id)
            } else {
                handleNewFlow()
            }
            setNotice('Workflow deleted.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Delete failed.')
        }
    }

    const handleExecuteTenderCommand = async (e?: React.FormEvent) => {
        e?.preventDefault()
        if (!commandInput.trim()) return
        setExecutingCommand(true)
        setError(null)
        setNotice(null)
        try {
            const res = await apiRequest<TenderCommandResult>('/api/v1/tender-command', {
                method: 'POST',
                body: JSON.stringify({
                    instruction: commandInput.trim(),
                    tenderId: selectedTenderId ? Number(selectedTenderId) : null
                })
            })
            setCommandResult(res)
            setNotice(
                `Executed on ${res.companyUsed.companyName}${
                    res.tenderUsed ? ` · ${res.tenderUsed.referenceNumber || res.tenderUsed.title}` : ''
                }.`
            )
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to execute tender command.')
        } finally {
            setExecutingCommand(false)
        }
    }

    const handleBuildTenderFlow = async () => {
        if (!commandInput.trim()) return
        setBuildingFlow(true)
        setError(null)
        setNotice(null)
        try {
            const graph = await apiRequest<FlowData>('/api/v1/agentflowv2-generator/generate', {
                method: 'POST',
                body: JSON.stringify({
                    question: commandInput.trim(),
                    tenderId: selectedTenderId ? Number(selectedTenderId) : null
                })
            })
            setActiveFlowId('')
            setFlowName(commandInput.trim().slice(0, 60))
            setLoadedFlowData(graph)
            setPromptInput(commandInput.trim())
            setCanvasKey((k) => k + 1)
            setNotice('Generated a tender automation workflow on the canvas. Review nodes, save, or Test Run.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to build workflow from prompt.')
        } finally {
            setBuildingFlow(false)
        }
    }

    const handleTestRun = async () => {
        if (!activeFlowId) return
        setRunning(true)
        setRunOutput('')
        setError(null)
        agentflowRef.current?.clearExecutionState()

        try {
            const user = auth.currentUser
            const token = user ? await user.getIdToken() : idToken
            const res = await fetch(`/api/v1/internal-prediction/${activeFlowId}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                    question: promptInput.trim() || commandInput.trim() || 'Run full tender compliance & readiness check.',
                    tenderId: selectedTenderId ? Number(selectedTenderId) : null,
                    streaming: true
                })
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            if (!res.body) throw new Error('Empty response stream')

            const reader = res.body.getReader()
            const decoder = new TextDecoder()
            let buffer = ''
            let acc = ''

            for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
                buffer += decoder.decode(chunk.value, { stream: true })
                const blocks = buffer.split('\n\n')
                buffer = blocks.pop() ?? ''

                for (const block of blocks) {
                    const lines = block.split('\n')
                    const eventLine = lines
                        .find((l) => l.startsWith('event:'))
                        ?.slice(6)
                        .trim()
                    const dataLine = lines
                        .find((l) => l.startsWith('data:'))
                        ?.slice(5)
                        .trim()
                    if (!dataLine) continue
                    try {
                        const parsed = JSON.parse(dataLine)
                        if (eventLine === 'nextAgentFlow' && parsed?.nodeId) {
                            agentflowRef.current?.setNodeExecutionStatus(
                                String(parsed.nodeId),
                                parsed.status as ExecutionStatus,
                                parsed.error ? String(parsed.error) : undefined
                            )
                        } else if (eventLine === 'token') {
                            acc += typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
                            setRunOutput(acc)
                        }
                    } catch {
                        // ignore non-json SSE line
                    }
                }
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Workflow execution failed.')
        } finally {
            setRunning(false)
        }
    }

    return (
        <div className='h-[calc(100vh-3.5rem)] flex flex-col'>
            {/* Tender Command Bar: "Tell Autom8 what to do" */}
            <div className='bg-[#F8FAFC] border-b border-[#E2E8F0] px-5 py-3 space-y-2.5 shrink-0'>
                <form onSubmit={handleExecuteTenderCommand} className='flex flex-wrap items-center gap-2.5'>
                    <div className='flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] shrink-0'>
                        <Terminal className='w-3.5 h-3.5 text-[#0F766E]' />
                        <span>Tell Autom8 What To Do:</span>
                    </div>

                    <select
                        aria-label='Target tender for automation'
                        value={selectedTenderId}
                        onChange={(e) => setSelectedTenderId(e.target.value)}
                        className='px-2.5 py-1.5 text-xs border border-[#CBD5E1] rounded-md bg-white max-w-[230px]'
                    >
                        <option value=''>All Company Vault & Compliance</option>
                        {tenderOptions.map((t) => (
                            <option key={t.id} value={String(t.id)}>
                                {t.referenceNumber ? `${t.referenceNumber} · ` : ''}
                                {t.title}
                            </option>
                        ))}
                    </select>

                    <input
                        type='text'
                        aria-label='Tell Autom8 what tender task to perform'
                        value={commandInput}
                        onChange={(e) => setCommandInput(e.target.value)}
                        placeholder='e.g. Check SBD gaps, verify Tax PIN & CSD, or draft our technical approach for this tender...'
                        className='flex-1 min-w-[240px] px-3 py-1.5 text-xs border border-[#CBD5E1] rounded-md bg-white'
                    />

                    <button
                        type='submit'
                        disabled={executingCommand || !commandInput.trim()}
                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium disabled:opacity-50 cursor-pointer'
                    >
                        <Sparkles className='w-3.5 h-3.5' />
                        <span>{executingCommand ? 'Running...' : 'Ask & Run on Tender'}</span>
                    </button>

                    <button
                        type='button'
                        disabled={buildingFlow || !commandInput.trim()}
                        onClick={() => void handleBuildTenderFlow()}
                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#0F172A] bg-white hover:bg-[#F1F5F9] text-[#0F172A] text-xs font-medium disabled:opacity-50 cursor-pointer'
                    >
                        <Wand2 className='w-3.5 h-3.5' />
                        <span>{buildingFlow ? 'Building...' : 'Build Tender Flow'}</span>
                    </button>
                </form>

                {/* Quick Tender Commands & Templates */}
                <div className='flex flex-wrap items-center justify-between gap-2 text-[11px]'>
                    <div className='flex flex-wrap items-center gap-1.5'>
                        <span className='font-semibold text-[#64748B] uppercase tracking-wider mr-1'>Quick Tasks:</span>
                        {QUICK_TENDER_PROMPTS.map((qp) => (
                            <button
                                key={qp.label}
                                type='button'
                                onClick={() => setCommandInput(qp.prompt)}
                                className='px-2 py-0.5 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-[#334155] cursor-pointer'
                            >
                                {qp.label}
                            </button>
                        ))}
                    </div>

                    {templates.length > 0 && (
                        <div className='flex flex-wrap items-center gap-1.5'>
                            <span className='font-semibold text-[#64748B] uppercase tracking-wider mr-1'>Tender Templates:</span>
                            {templates.map((tpl) => (
                                <button
                                    key={tpl.id}
                                    type='button'
                                    onClick={() => handleLoadTemplate(tpl)}
                                    title={tpl.description}
                                    className='inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#CCFBF1] bg-[#F0FDFA] hover:bg-[#CCFBF1] text-[#0F766E] font-medium cursor-pointer'
                                >
                                    <FileCheck2 className='w-3 h-3' />
                                    <span>
                                        {tpl.name.split(' ')[0]} {tpl.name.split(' ')[1]}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Workflow Persistence & Control Bar */}
            <div className='bg-white border-b border-[#E2E8F0] px-5 py-2 flex flex-wrap items-center justify-between gap-3 shrink-0'>
                <div className='flex flex-wrap items-center gap-2.5'>
                    <select
                        aria-label='Saved workflows'
                        value={activeFlowId}
                        onChange={(e) => handleSelectFlow(e.target.value)}
                        className='px-2.5 py-1 text-xs border border-[#E2E8F0] rounded bg-white min-w-[180px]'
                    >
                        <option value=''>— Draft / Template Canvas —</option>
                        {flows.map((f) => (
                            <option key={f.id} value={f.id}>
                                {f.name}
                            </option>
                        ))}
                    </select>

                    <input
                        type='text'
                        aria-label='Workflow name'
                        value={flowName}
                        onChange={(e) => setFlowName(e.target.value)}
                        className='px-2.5 py-1 text-xs border border-[#E2E8F0] rounded w-64'
                        placeholder='Tender Workflow Name'
                    />

                    <button
                        type='button'
                        onClick={handleNewFlow}
                        className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] cursor-pointer'
                    >
                        <Plus className='w-3.5 h-3.5' /> Blank
                    </button>
                </div>

                <div className='flex items-center gap-2'>
                    {notice && <span className='text-xs text-emerald-700 max-w-xs truncate'>{notice}</span>}
                    {error && <span className='text-xs text-red-700 max-w-xs truncate'>{error}</span>}

                    <button
                        type='button'
                        onClick={() => void handleSave()}
                        disabled={saving}
                        className='inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                    >
                        <Save className='w-3.5 h-3.5' />
                        <span>{saving ? 'Saving...' : 'Save Flow'}</span>
                    </button>

                    {activeFlowId && (
                        <>
                            <button
                                type='button'
                                onClick={() => setShowRunModal(true)}
                                className='inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-medium cursor-pointer'
                            >
                                <Play className='w-3.5 h-3.5' />
                                <span>Run Pipeline</span>
                            </button>
                            <button
                                type='button'
                                onClick={handleDelete}
                                aria-label='Delete workflow'
                                className='p-1.5 rounded border border-[#E2E8F0] hover:bg-red-50 text-[#64748B] hover:text-red-700 cursor-pointer'
                            >
                                <Trash2 className='w-3.5 h-3.5' />
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Grounded Tender Command Output Panel */}
            {commandResult && (
                <div className='bg-white border-b border-[#E2E8F0] px-5 py-3 max-h-60 overflow-y-auto shrink-0'>
                    <div className='flex items-center justify-between gap-2 mb-1.5'>
                        <div className='text-xs font-semibold text-[#0F172A] flex flex-wrap items-center gap-2'>
                            <span>Autom8 Tender Execution Output</span>
                            <span className='px-2 py-0.5 rounded bg-[#F1F5F9] text-[#475569] text-[10px] font-medium'>
                                Company: {commandResult.companyUsed.companyName}
                            </span>
                            {commandResult.tenderUsed && (
                                <span className='px-2 py-0.5 rounded bg-[#CCFBF1] text-[#0F766E] text-[10px] font-medium'>
                                    Tender: {commandResult.tenderUsed.referenceNumber || commandResult.tenderUsed.title}
                                </span>
                            )}
                        </div>
                        <button
                            type='button'
                            onClick={() => setCommandResult(null)}
                            aria-label='Close tender command output'
                            className='text-xs text-[#64748B] hover:text-[#0F172A] cursor-pointer'
                        >
                            Dismiss
                        </button>
                    </div>
                    <pre className='text-xs text-[#1E293B] whitespace-pre-wrap font-sans leading-relaxed'>{commandResult.answer}</pre>
                    {commandResult.citations.length > 0 && (
                        <div className='mt-2 pt-2 border-t border-[#F1F5F9] flex flex-wrap items-center gap-1.5 text-[10px] text-[#64748B]'>
                            <span className='font-semibold uppercase'>Vault Sources Cited:</span>
                            {commandResult.citations.map((c, idx) => (
                                <span key={idx} className='px-1.5 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]'>
                                    {c.title} ({c.category})
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Preserved @flowiseai/agentflow Visual Canvas */}
            <div className='flex-1 min-h-0 relative'>
                <Agentflow
                    key={canvasKey}
                    ref={agentflowRef}
                    apiBaseUrl=''
                    token={idToken || undefined}
                    initialFlow={loadedFlowData}
                    showDefaultHeader={false}
                    onSave={(flow: FlowData) => void handleSave(flow)}
                    requestInterceptor={(config) => {
                        if (idTokenRef.current) {
                            config.headers.set('Authorization', `Bearer ${idTokenRef.current}`)
                        }
                        return config
                    }}
                />
            </div>

            {/* SSE Workflow Test Run Modal */}
            {showRunModal && (
                <div className='fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4' role='dialog' aria-modal='true'>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg shadow-lg w-full max-w-2xl overflow-hidden'>
                        <div className='px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between'>
                            <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Run Tender Pipeline: {flowName}</h3>
                            <button
                                type='button'
                                onClick={() => setShowRunModal(false)}
                                aria-label='Close test run dialog'
                                className='p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer'
                            >
                                <X className='w-4 h-4' />
                            </button>
                        </div>
                        <div className='p-5 space-y-3'>
                            <div>
                                <label htmlFor='run-modal-tender' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Target Tender Context
                                </label>
                                <select
                                    id='run-modal-tender'
                                    value={selectedTenderId}
                                    onChange={(e) => setSelectedTenderId(e.target.value)}
                                    className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white'
                                >
                                    <option value=''>All Active Company Knowledge Vault</option>
                                    {tenderOptions.map((t) => (
                                        <option key={t.id} value={String(t.id)}>
                                            {t.referenceNumber ? `${t.referenceNumber} · ` : ''}
                                            {t.title}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label htmlFor='run-modal-prompt' className='block text-xs font-medium text-[#475569] mb-1'>
                                    What should this pipeline do?
                                </label>
                                <textarea
                                    id='run-modal-prompt'
                                    rows={3}
                                    value={promptInput}
                                    onChange={(e) => setPromptInput(e.target.value)}
                                    placeholder='Enter tender instruction or compliance verification query...'
                                    className='w-full p-2.5 text-xs border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div className='flex justify-end'>
                                <button
                                    type='button'
                                    disabled={running}
                                    onClick={handleTestRun}
                                    className='px-4 py-1.5 rounded-md bg-[#0F766E] text-white text-xs font-medium disabled:opacity-50 cursor-pointer'
                                >
                                    {running ? 'Executing Tender Pipeline...' : 'Execute Pipeline'}
                                </button>
                            </div>
                            {runOutput && (
                                <div className='p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] max-h-72 overflow-y-auto'>
                                    <div className='text-[11px] font-semibold text-[#64748B] mb-1'>GROUNDED PIPELINE OUTPUT</div>
                                    <pre className='text-xs text-[#0F172A] whitespace-pre-wrap font-sans leading-relaxed'>{runOutput}</pre>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
