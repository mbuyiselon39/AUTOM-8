export interface UserSession {
    uid: string
    email: string
    name: string
    role: string
    subscriptionTier?: 'free' | 'pro' | 'team' | 'premium'
    activeCompanyId?: number | null
    companyCount?: number
    maxAllowedForPlan?: number | null
}

export interface BankingDetails {
    bankName?: string
    branchCode?: string
    accountName?: string
    accountNumber?: string
    accountType?: string
}

export interface DirectorRecord {
    name: string
    idNumber?: string
    role?: string
    ownershipPercent?: number
    appointmentDate?: string
    hdStatus?: string
}

export interface ProjectReference {
    client: string
    projectName: string
    contractValue?: string
    period?: string
    contactPerson?: string
    contactPhone?: string
    summary?: string
}

export interface TeamMemberRecord {
    name: string
    role: string
    qualification?: string
    yearsExperience?: number
    professionalReg?: string
}

export interface CertificationRecord {
    name: string
    issuer?: string
    certificateNumber?: string
    expiryDate?: string
}

export interface AuthorisedSignatory {
    name: string
    idNumber?: string
    title?: string
    email?: string
    signingLimit?: string
}

export interface MasterDataConflictItem {
    id: string
    field: string
    profileValue: string
    documentTitle: string
    documentValue: string
    severity: 'high' | 'medium'
    resolved: boolean
}

export interface CompanyProfile {
    id: number
    userId: string
    isPrimary?: boolean
    companyName: string
    tradingName: string | null
    registrationNumber: string | null
    taxPin: string | null
    taxComplianceStatus: string | null
    taxExpiryDate: string | null
    vatNumber: string | null
    csdNumber: string | null
    csdStatus: string | null
    bbbeeLevel: string | null
    bbbeeCertificateNumber: string | null
    bbbeeExpiryDate: string | null
    cidbGrading: string | null
    contactEmail: string | null
    contactPhone: string | null
    physicalAddress: string | null
    postalAddress: string | null
    billingAddress?: string | null
    website: string | null
    capabilityStatement: string | null
    industryClassifications?: string[] | null
    geographicCoverage?: string[] | null
    subscriptionTier?: string | null
    bankingDetails: BankingDetails | null
    directors: DirectorRecord[] | null
    authorisedSignatories?: AuthorisedSignatory[] | null
    projectReferences: ProjectReference[] | null
    teamMembers: TeamMemberRecord[] | null
    certifications: CertificationRecord[] | null
    masterDataConflicts?: MasterDataConflictItem[] | null
    version: number
    updatedAt: string
}

export interface VaultDocument {
    id: number
    category: string
    title: string
    fileName: string
    mimeType: string
    fileSize: number
    docNumber: string | null
    issueDate: string | null
    expiryDate: string | null
    verified: boolean
    verifiedBy: string | null
    verifiedAt: string | null
    status: string
    computedStatus: 'active' | 'expiring_soon' | 'expired' | 'superseded'
    version: number
    vectorized: boolean
    createdAt: string
}

export interface VaultCoverageCategory {
    key: string
    label: string
    mandatory: boolean
    status: 'present' | 'expired' | 'expiring_soon' | 'missing'
    verified: boolean
    documentCount: number
    latestDocId: number | null
    latestExpiry: string | null
}

export interface VaultCoverage {
    profileCompletePercent: number
    mandatoryCoveragePercent: number
    complianceHealthScore?: number
    totalDocuments: number
    expiredCount: number
    expiringSoonCount: number
    missingMandatory: string[]
    categories: VaultCoverageCategory[]
}

export interface TenderListItem {
    id: number
    companyId?: number | null
    title: string
    referenceNumber: string | null
    issuingOrganization: string | null
    category: string | null
    closingDate: string | null
    status: string
    processingProgress: number
    processingStage: string | null
    extractionConfidence: number | null
    winProbability: number | null
    redFlagCount: number
    analysisStatus: string
    createdAt: string
    updatedAt: string
}

export interface ParsedPageElement {
    pageNumber: number
    text: string
    headings: string[]
    tables: Array<{ rows: string[][] }>
    checkboxes: Array<{ label: string; checked: boolean }>
    requiresManualReview: boolean
}

export interface TenderFileRecord {
    id: number
    tenderId: number
    fileName: string
    mimeType: string
    fileSize: number
    parseStatus: string
    pageCount: number
    extractionConfidence: number
    requiresManualReview: boolean
    reviewNotes: string | null
    parsedElements: {
        pages: ParsedPageElement[]
        acroFormFields: Array<{ name: string; type: string; value?: string }>
        usedOcr: boolean
    } | null
    extractedText: string | null
    errorMessage: string | null
}

export interface MandatoryRequirementItem {
    id: string
    category: string
    requirement: string
    classification: 'mandatory' | 'conditional' | 'recommended' | 'confirmation_required'
    satisfied: boolean
    severity: 'critical' | 'major' | 'minor'
    vaultEvidence?: string
    sourcePage?: number
    sourceClause?: string
    note?: string
}

export interface DisqualificationFlagItem {
    id: string
    severity: 'high' | 'medium' | 'low'
    issue: string
    missingOrExpiredItem?: string
    recommendation: string
    sourcePage?: number
    sourceClause?: string
}

export interface StrategicAdviceItem {
    id: string
    priority: 'high' | 'medium' | 'low'
    area: 'technical' | 'pricing' | 'compliance' | 'team' | 'presentation'
    recommendation: string
    rationale: string
    sourcePage?: number
    sourceSection?: string
    userDecision: 'pending' | 'accepted' | 'rejected' | 'edited'
    userFeedback?: string
}

export interface TenderAnalysis {
    id: number
    tenderId: number
    status: string
    model: string | null
    winProbability: number | null
    winFactors: Array<{ factor: string; impact: number; note?: string }> | null
    briefing: {
        tenderSummary: string
        keyDates: Array<{ label: string; date: string; sourcePage?: number }>
        mandatoryBriefingSession: {
            required: boolean
            date?: string
            venue?: string
            sourcePage?: number
        }
        submissionInstructions: string[]
    } | null
    mandatoryRequirements: MandatoryRequirementItem[] | null
    disqualificationRedFlags: DisqualificationFlagItem[] | null
    evaluationCriteria: {
        method: string
        functionalityThreshold?: number
        twoEnvelopeProcess?: boolean
        pricePreferenceSplit?: string
        specificGoalsNotes?: string
        breakdown: Array<{
            criterion: string
            weight: number
            maxPoints: number
            minimumScore?: number
            notes?: string
            sourcePage?: number
        }>
    } | null
    strategicAdvice: StrategicAdviceItem[] | null
    requiredReturnables: Array<{
        formCode: string
        name: string
        mandatory: boolean
        orderIndex: number
        sourcePage?: number
        status: 'ready' | 'needs_review' | 'missing_info'
    }> | null
    coverageSummary: {
        required: number
        present: number
        expired: number
        missing: number
    } | null
    errorMessage: string | null
}

export interface FormFieldRecord {
    id: number
    tenderId: number
    formType: string
    formLabel: string
    fieldKey: string
    label: string
    fieldOrder: number
    value: string | null
    aiSuggestedValue: string | null
    source: string | null
    sourceDocument: string | null
    sourcePage: number | null
    originalSnippet: string | null
    confidence: number
    mandatory: boolean
    status: 'auto_filled' | 'needs_review' | 'missing' | 'approved' | 'rejected' | 'edited'
    approvedBy: string | null
    approvedAt: string | null
}

export interface TenderExportRecord {
    id: number
    tenderId: number
    status: string
    exportFormat: 'zip' | 'pdf'
    fileName: string
    manifest: Array<{
        order: number
        fileName: string
        formType: string
        status: 'ready' | 'incomplete' | 'warning'
        notes?: string
    }> | null
    preSubmissionChecklist: Array<{
        item: string
        passed: boolean
        severity: 'blocker' | 'warning' | 'ok'
        detail?: string
    }> | null
    createdAt: string
}

export interface TenderDetail {
    tender: TenderListItem & {
        briefingDate: string | null
        briefingVenue: string | null
        submissionMethod: string | null
        estimatedValue: string | null
        metadata: {
            tenderNumber?: string
            issuingOrganization?: string
            closingDate?: string
            briefingSession?: string
            submissionMethod?: string
            evaluationSystem?: string
            requiredReturnables?: string[]
            documentOrder?: string[]
        } | null
        submissionChecklist?: boolean[] | null
    }
    files: TenderFileRecord[]
    analysis: TenderAnalysis | null
    formFields: FormFieldRecord[]
    exports: TenderExportRecord[]
}

export interface AuditLogRecord {
    id: number
    entityType: string
    entityId: string
    action: string
    actorEmail: string
    details: Record<string, unknown> | null
    createdAt: string
}

export interface ChatflowRecord {
    id: string
    name: string
    type: string
    flowData: string
    deployed: boolean
    createdAt: string
    updatedAt: string
}

export interface CompaniesSummary {
    subscriptionTier: 'free' | 'pro' | 'team' | 'premium'
    activeCompanyId: number
    currentCount: number
    maxAllowedForPlan: number | null
    requiresPremiumForMore: boolean
    companies: CompanyProfile[]
}

export interface ExtractedCompanyCertificateDetails {
    companyName: string
    tradingName: string
    registrationNumber: string
    taxPin: string
    taxComplianceStatus: 'compliant' | 'pending' | 'non_compliant' | ''
    taxExpiryDate: string
    vatNumber: string
    csdNumber: string
    csdStatus: 'active' | 'pending' | 'suspended' | ''
    bbbeeLevel: string
    bbbeeCertificateNumber: string
    bbbeeExpiryDate: string
    cidbGrading: string
    contactEmail: string
    contactPhone: string
    physicalAddress: string
    postalAddress: string
    directors: DirectorRecord[]
    detectedDocuments: Array<{
        fileName: string
        detectedCategory: string
        title: string
        docNumber: string
        issueDate: string
        expiryDate: string
        summary: string
    }>
    confidence: number
    notes: string[]
}

export interface CertificateExtractResponse {
    extracted: ExtractedCompanyCertificateDetails
    postalDerivedFromPhysical: boolean
}

export interface TenderTemplateRecord {
    id: string
    name: string
    description: string
    samplePrompt: string
    flowData: {
        nodes: unknown[]
        edges: unknown[]
    }
}

export interface TenderCommandResult {
    answer: string
    companyUsed: { id: number; companyName: string }
    tenderUsed: { id: number; title: string; referenceNumber: string } | null
    citations: Array<{ title: string; category: string; similarity: number }>
}

// ── Tenderpreneur Automation Suite Types ──────────────────────────────────────

export interface FitReasonItem {
    criterion: string
    matched: boolean
    scoreDelta: number
    detail: string
}

export interface DiscoveredTenderRecord {
    id: number
    sourcePortal: string
    title: string
    referenceNumber: string
    dedupKey: string
    buyer: string
    sector: string
    province: string
    tenderType: string
    cidbRequired: string | null
    estimatedValue: string | null
    closingDate: string
    briefingDate: string | null
    publishedDate: string | null
    summary: string | null
    amendmentStatus: string
    amendmentNotes: string | null
    fitScore: number
    fitReasoning: FitReasonItem[]
    bookmarked: boolean
    importedTenderId: number | null
}

export interface SavedSearchRecord {
    id: number
    name: string
    keywords: string | null
    sectors: string[] | null
    provinces: string[] | null
    minCidb: string | null
    channels: string[] | null
    digestFrequency: string
    active: boolean
    createdAt: string
}

export interface ComplianceTaskRecord {
    id: number
    documentId: number | null
    tenderId: number | null
    category: string
    title: string
    ownerEmail: string
    dueDate: string | null
    expiryDate: string | null
    severity: 'critical' | 'warning' | 'info'
    status: 'open' | 'in_progress' | 'resolved'
    evidenceNotes: string | null
    createdAt: string
}

export interface ProposalEvidenceLink {
    sourceTitle: string
    sourceType: string
    excerpt: string
}

export interface ProposalSectionRecord {
    id: number
    tenderId: number | null
    sectionType: string
    title: string
    buyerProfile: 'municipality' | 'government' | 'soe' | 'private'
    content: string
    evidenceLinks: ProposalEvidenceLink[]
    confidence: number
    status: 'draft' | 'approved' | 'stale'
    approvedBy: string | null
    approvedAt: string | null
    version: number
    staleReason: string | null
    updatedAt: string
}

export interface PricingLineItem {
    id: string
    code: string
    description: string
    unit: string
    quantity: number
    unitRate: number
    labourCost: number
    materialCost: number
    equipmentCost: number
    subcontractorCost: number
    lineTotal: number
    confidence: number
    flaggedIssue?: string
}

export interface PricingQuotationItem {
    id: string
    itemName: string
    supplier: string
    contact: string
    amount: number
    sourceType: 'upload' | 'verbal' | 'requested'
    notes?: string
    createdAt: string
}

export interface PriceScoutOption {
    supplierTier: string
    sourceNote: string
    estimatedUnitRateZar: number
    leadTime: string
    isVerifiedQuote: false
}

export interface PriceScoutResult {
    itemDescription: string
    disclaimer: string
    benchmarks: PriceScoutOption[]
    rfqTemplate: string
}

export interface PricingScheduleRecord {
    id: number
    tenderId: number
    currency: string
    vatRate: number
    overheadPercent: number
    targetMarginPercent: number
    lineItems: PricingLineItem[]
    quotations?: PricingQuotationItem[]
    subtotal: number
    vatAmount: number
    grandTotal: number
    validationIssues: Array<{ severity: 'error' | 'warning'; lineId?: string; message: string }>
    scenarios: Array<{
        name: string
        deliveryModel: string
        marginPercent: number
        overheadPercent: number
        totalExclVat: number
        totalInclVat: number
        notes: string
    }>
    paymentTerms: string | null
    cashflowNotes: string | null
    bidNoBidRecommendation: {
        verdict: 'bid' | 'conditional_bid' | 'no_bid'
        score: number
        marginHealth: string
        capacityFit: string
        complianceRisk: string
        rationale: string[]
    } | null
}

export interface JvPartnerRecord {
    id: number
    consortiumId: number
    companyName: string
    registrationNumber: string | null
    role: 'lead' | 'partner' | 'subcontractor'
    workSharePercent: number
    csdNumber: string | null
    csdStatus: string | null
    taxPinStatus: string | null
    bbbeeLevel: string | null
    cidbGrading: string | null
    insuranceStatus: string | null
    signatoryName: string | null
    signatoryEmail: string | null
    deliverables: string | null
    outstandingDocs: string[]
    approvalStatus: 'pending' | 'approved' | 'blocked'
    shareToken: string
}

export interface JvWorkspaceData {
    consortium: {
        id: number
        tenderId: number
        name: string
        leadPartnerName: string | null
        agreementStatus: 'drafting' | 'review' | 'signed'
        notes: string | null
    }
    partners: JvPartnerRecord[]
    validation: {
        totalWorkShare: number
        workShareValid: boolean
        partnerCount: number
        allPartnersApproved: boolean
        blockingGaps: string[]
        readyForSubmission: boolean
    }
}

export interface DeadlineRecord {
    id: number
    tenderId: number | null
    title: string
    eventType: string
    dueAt: string
    ownerEmail: string
    locationOrUrl: string | null
    mandatory: boolean
    status: 'upcoming' | 'completed' | 'overdue'
    notes: string | null
    hasCollision?: boolean
}

export interface SubmissionWorkspaceData {
    latestExport: TenderExportRecord | null
    submissions: Array<{
        id: number
        portalName: string
        submissionMethod: string
        fileCount: number
        totalSizeBytes: number
        namingValid: boolean
        sizeValid: boolean
        orderValid: boolean
        receiptReference: string | null
        submittedBy: string | null
        submittedAt: string | null
        status: string
        notes: string | null
    }>
    checks: Array<{ label: string; passed: boolean; detail: string }>
    metrics: {
        fileCount: number
        estimatedBytes: number
        namingValid: boolean
        sizeValid: boolean
        orderValid: boolean
    }
}

export interface TenderOutcomeRecord {
    id: number
    tenderId: number
    outcome: 'pending' | 'won' | 'lost' | 'disqualified' | 'cancelled'
    buyer: string | null
    sector: string | null
    tenderType: string | null
    awardValue: number | null
    ourBidAmount: number | null
    winningBidAmount: number | null
    winningBidder: string | null
    functionalityScore: number | null
    priceScore: number | null
    bbbeeScore: number | null
    disqualificationReason: string | null
    lessonsLearned: string | null
    weakSections: string[] | null
    awardDate: string | null
}

export interface NotificationRecord {
    id: number
    category: string
    severity: 'critical' | 'warning' | 'info'
    title: string
    message: string
    read: boolean
    actionRoute: string | null
    createdAt: string
}

export interface CommandOverviewData {
    companyName: string
    subscriptionTier: string
    kpis: {
        complianceHealthScore: number
        activePipelineCount: number
        submittedCount: number
        criticalRiskCount: number
        expiringSoonCount: number
        upcomingDeadlineCount: number
        discoveryMatchCount: number
        winRatePercent: number
        avgWinProbability: number
        approvedLibrarySections: number
    }
    topOpportunities: DiscoveredTenderRecord[]
    urgentTasks: ComplianceTaskRecord[]
    upcomingDeadlines: DeadlineRecord[]
    activeTenders: TenderListItem[]
    unreadNotifications: number
}

export interface SafetyFileSectionItem {
    id: string
    code: string
    title: string
    mode: 'ai' | 'manual'
    status: 'pending' | 'ready' | 'needs_review'
    content: string
    sourceNote?: string
    updatedAt?: string
}

export interface SafetyHazardItem {
    id: string
    activity: string
    hazard: string
    likelihood: number
    severity: number
    control: string
}

export interface SafetyAppointmentItem {
    id: string
    role: string
    regulation: string
    personName: string
    idOrRegNumber: string
    expiryDate: string
}

export interface SafetyFileRecord {
    id: number
    userId: string
    companyId: number | null
    tenderId: number | null
    title: string
    clientName: string | null
    siteLocation: string | null
    contractorName: string | null
    projectScope: string | null
    sections: SafetyFileSectionItem[]
    hazards: SafetyHazardItem[]
    appointments: SafetyAppointmentItem[]
    status: 'draft' | 'in_review' | 'approved'
    createdAt: string
    updatedAt: string
}
