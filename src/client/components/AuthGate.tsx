import { useState } from 'react'
import { ShieldCheck, FileText, Sparkles, Workflow } from 'lucide-react'
import { signInWithGoogle } from '../lib/firebase'

export function Autom8Logo({ size = 28 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox='0 0 64 64' fill='none' aria-hidden='true'>
            <rect width='64' height='64' rx='14' fill='#0F172A' />
            <path d='M18 46L30.5 16H36L48.5 46H42.2L39.4 39H27.1L24.3 46H18ZM29.1 34H37.4L33.25 23.4L29.1 34Z' fill='#F8FAFC' />
            <circle cx='48' cy='18' r='5' fill='#14B8A6' />
        </svg>
    )
}

export function AuthGate({ errorMessage }: { errorMessage?: string | null }) {
    const [signingIn, setSigningIn] = useState(false)
    const [authError, setAuthError] = useState<string | null>(errorMessage || null)

    const handleGoogleSignIn = async () => {
        setSigningIn(true)
        setAuthError(null)
        try {
            await signInWithGoogle()
        } catch (error) {
            setAuthError(error instanceof Error ? error.message : 'Unable to complete Google sign-in. Please try again.')
        } finally {
            setSigningIn(false)
        }
    }

    return (
        <div className='min-h-screen bg-[#F8FAFC] flex flex-col justify-between'>
            <header className='border-b border-[#E2E8F0] bg-white px-6 py-4 flex items-center justify-between'>
                <div className='flex items-center gap-3'>
                    <Autom8Logo size={32} />
                    <div>
                        <span className='font-display font-bold text-lg tracking-tight text-[#0F172A]'>Autom8</span>
                        <span className='ml-2 text-xs text-[#64748B]'>Tender Automation & Compliance</span>
                    </div>
                </div>
                <span className='text-xs text-[#64748B]'>Enterprise Procurement Workspace</span>
            </header>

            <main className='flex-1 flex items-center justify-center px-6 py-12'>
                <div className='w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden shadow-xs'>
                    <div className='lg:col-span-7 p-8 lg:p-10 border-b lg:border-b-0 lg:border-r border-[#E2E8F0]'>
                        <p className='text-xs font-semibold uppercase tracking-wider text-[#0F766E] mb-3'>Tender Operations Platform</p>
                        <h1 className='font-display text-2xl lg:text-3xl font-bold text-[#0F172A] tracking-tight leading-tight mb-4'>
                            Verify compliance, draft proposals, and assemble audit-ready bid packs.
                        </h1>
                        <p className='text-sm text-[#475569] leading-relaxed mb-8'>
                            Autom8 combines layout-aware RFQ/RFP parsing, a pgvector-indexed Company Knowledge Vault, disqualification risk
                            scoring, human-in-the-loop SBD returnable review, and visual Agentflow orchestration.
                        </p>

                        <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
                            <div className='p-3.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC]'>
                                <div className='flex items-center gap-2 text-[#0F172A] font-medium text-sm mb-1'>
                                    <ShieldCheck className='w-4 h-4 text-[#0F766E]' />
                                    Company Knowledge Vault
                                </div>
                                <p className='text-xs text-[#64748B]'>
                                    Track CIPC, SARS Tax PIN, CSD, B-BBEE, CIDB, and director records with expiry alerts.
                                </p>
                            </div>
                            <div className='p-3.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC]'>
                                <div className='flex items-center gap-2 text-[#0F172A] font-medium text-sm mb-1'>
                                    <FileText className='w-4 h-4 text-[#0F766E]' />
                                    SBD & Returnable Autofill
                                </div>
                                <p className='text-xs text-[#64748B]'>
                                    Split-screen side-by-side verification for SBD 1, 4, 6.1, pricing, and AcroForms.
                                </p>
                            </div>
                            <div className='p-3.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC]'>
                                <div className='flex items-center gap-2 text-[#0F172A] font-medium text-sm mb-1'>
                                    <Sparkles className='w-4 h-4 text-[#0F766E]' />
                                    Strategic Compliance Advisory
                                </div>
                                <p className='text-xs text-[#64748B]'>
                                    Identify administrative red flags and scoring criteria backed by source page citations.
                                </p>
                            </div>
                            <div className='p-3.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC]'>
                                <div className='flex items-center gap-2 text-[#0F172A] font-medium text-sm mb-1'>
                                    <Workflow className='w-4 h-4 text-[#0F766E]' />
                                    Agentflow Automation Studio
                                </div>
                                <p className='text-xs text-[#64748B]'>
                                    Build, save, and execute custom multi-step agent pipelines connected to your vault.
                                </p>
                            </div>
                        </div>
                    </div>

                    <div className='lg:col-span-5 p-8 lg:p-10 flex flex-col justify-center bg-[#F8FAFC]'>
                        <h2 className='font-display text-lg font-semibold text-[#0F172A] mb-2'>Sign in to Autom8</h2>
                        <p className='text-xs text-[#64748B] mb-6 leading-relaxed'>
                            Authenticate with your Google workspace account to access your isolated Company Knowledge Vault, tenders, and
                            saved workflows.
                        </p>

                        {authError && (
                            <div className='mb-4 p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-700'>{authError}</div>
                        )}

                        <button
                            type='button'
                            onClick={handleGoogleSignIn}
                            disabled={signingIn}
                            className='w-full py-2.5 px-4 rounded-md bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-60 text-white text-sm font-medium transition-colors flex items-center justify-center gap-2.5 cursor-pointer'
                        >
                            <span>{signingIn ? 'Connecting to Google...' : 'Continue with Google'}</span>
                        </button>

                        <p className='mt-5 text-[11px] text-[#64748B] leading-relaxed'>
                            Autom8 prepares compliance packs for human sign-off and never submits bids automatically without authorised user
                            review.
                        </p>
                    </div>
                </div>
            </main>

            <footer className='border-t border-[#E2E8F0] bg-white px-6 py-3 flex flex-wrap items-center justify-between text-xs text-[#64748B]'>
                <span>Autom8 Tender Automation & Compliance Platform</span>
                <span>All uploaded documents and generated packs remain isolated per authenticated organisation.</span>
            </footer>
        </div>
    )
}
