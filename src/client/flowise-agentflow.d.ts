declare module '@flowiseai/agentflow' {
    import type { ForwardRefExoticComponent, RefAttributes } from 'react'
    import type { InternalAxiosRequestConfig } from 'axios'

    export type ExecutionStatus = 'INPROGRESS' | 'FINISHED' | 'ERROR' | 'STOPPED' | 'TERMINATED' | 'TIMEOUT'

    export interface FlowData {
        nodes: unknown[]
        edges: unknown[]
        viewport?: { x: number; y: number; zoom: number }
    }

    export interface AgentFlowInstance {
        getFlow(): FlowData
        toJSON(): string
        validate(): { valid: boolean; errors: unknown[] }
        fitView(): void
        setNodeExecutionStatus(nodeId: string, status: ExecutionStatus, error?: string): void
        clearExecutionState(): void
    }

    export interface AgentflowProps {
        apiBaseUrl: string
        token?: string
        initialFlow?: FlowData
        isDarkMode?: boolean
        readOnly?: boolean
        enableGenerator?: boolean
        showDefaultHeader?: boolean
        showDefaultPalette?: boolean
        onFlowChange?: (flow: FlowData) => void
        onSave?: (flow: FlowData) => void
        onFlowGenerated?: (flow: FlowData) => void
        requestInterceptor?: (config: InternalAxiosRequestConfig) => InternalAxiosRequestConfig
    }

    export const Agentflow: ForwardRefExoticComponent<AgentflowProps & RefAttributes<AgentFlowInstance>>
}
