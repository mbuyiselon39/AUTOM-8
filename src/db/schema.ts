import { relations } from 'drizzle-orm'
import { boolean, index, integer, jsonb, pgTable, real, serial, text, timestamp, vector } from 'drizzle-orm/pg-core'

export const users = pgTable('users', {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    displayName: text('display_name'),
    role: text('role').notNull().default('admin'),
    subscriptionTier: text('subscription_tier').notNull().default('pro'),
    activeCompanyId: integer('active_company_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull()
})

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

export interface AuthorisedSignatory {
    name: string
    idNumber?: string
    title?: string
    email?: string
    signingLimit?: string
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

export interface MasterDataConflictItem {
    id: string
    field: string
    profileValue: string
    documentTitle: string
    documentValue: string
    severity: 'high' | 'medium'
    resolved: boolean
}

export const companyProfiles = pgTable(
    'company_profiles',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        isPrimary: boolean('is_primary').notNull().default(false),
        companyName: text('company_name').notNull().default(''),
        tradingName: text('trading_name').default(''),
        registrationNumber: text('registration_number').default(''),
        taxPin: text('tax_pin').default(''),
        taxComplianceStatus: text('tax_compliance_status').default('pending'),
        taxExpiryDate: text('tax_expiry_date').default(''),
        vatNumber: text('vat_number').default(''),
        csdNumber: text('csd_number').default(''),
        csdStatus: text('csd_status').default('pending'),
        bbbeeLevel: text('bbbee_level').default(''),
        bbbeeCertificateNumber: text('bbbee_certificate_number').default(''),
        bbbeeExpiryDate: text('bbbee_expiry_date').default(''),
        cidbGrading: text('cidb_grading').default(''),
        contactEmail: text('contact_email').default(''),
        contactPhone: text('contact_phone').default(''),
        physicalAddress: text('physical_address').default(''),
        postalAddress: text('postal_address').default(''),
        billingAddress: text('billing_address').default(''),
        website: text('website').default(''),
        capabilityStatement: text('capability_statement').default(''),
        industryClassifications: jsonb('industry_classifications').$type<string[]>().default([]),
        geographicCoverage: jsonb('geographic_coverage').$type<string[]>().default([]),
        subscriptionTier: text('subscription_tier').default('pro'),
        bankingDetails: jsonb('banking_details').$type<BankingDetails>().default({}),
        directors: jsonb('directors').$type<DirectorRecord[]>().default([]),
        authorisedSignatories: jsonb('authorised_signatories').$type<AuthorisedSignatory[]>().default([]),
        projectReferences: jsonb('project_references').$type<ProjectReference[]>().default([]),
        teamMembers: jsonb('team_members').$type<TeamMemberRecord[]>().default([]),
        certifications: jsonb('certifications').$type<CertificationRecord[]>().default([]),
        masterDataConflicts: jsonb('master_data_conflicts').$type<MasterDataConflictItem[]>().default([]),
        version: integer('version').notNull().default(1),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('company_profiles_user_idx').on(table.userId)]
)

export const companyDocuments = pgTable(
    'company_documents',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        companyId: integer('company_id').references(() => companyProfiles.id, { onDelete: 'cascade' }),
        category: text('category').notNull(),
        title: text('title').notNull(),
        fileName: text('file_name').notNull(),
        mimeType: text('mime_type').notNull(),
        fileSize: integer('file_size').notNull().default(0),
        storageKey: text('storage_key').notNull(),
        docNumber: text('doc_number').default(''),
        issueDate: text('issue_date').default(''),
        expiryDate: text('expiry_date').default(''),
        verified: boolean('verified').notNull().default(false),
        verifiedBy: text('verified_by'),
        verifiedAt: timestamp('verified_at'),
        status: text('status').notNull().default('active'),
        version: integer('version').notNull().default(1),
        parentDocId: integer('parent_doc_id'),
        extractedText: text('extracted_text').default(''),
        vectorized: boolean('vectorized').notNull().default(false),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('company_documents_user_idx').on(table.userId), index('company_documents_cat_idx').on(table.userId, table.category)]
)

export interface VaultChunkMetadata {
    category?: string
    title?: string
    fileName?: string
    page?: number
}

export const vaultChunks = pgTable(
    'vault_chunks',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        companyId: integer('company_id').references(() => companyProfiles.id, { onDelete: 'cascade' }),
        documentId: integer('document_id').references(() => companyDocuments.id, {
            onDelete: 'cascade'
        }),
        sourceType: text('source_type').notNull(),
        chunkIndex: integer('chunk_index').notNull(),
        content: text('content').notNull(),
        metadata: jsonb('metadata').$type<VaultChunkMetadata>().default({}),
        embedding: vector('embedding', { dimensions: 768 }),
        createdAt: timestamp('created_at').defaultNow().notNull()
    },
    (table) => [index('vault_chunks_user_idx').on(table.userId), index('vault_chunks_doc_idx').on(table.documentId)]
)

export interface TenderMetadataJson {
    tenderNumber?: string
    issuingOrganization?: string
    closingDate?: string
    briefingSession?: string
    submissionMethod?: string
    evaluationSystem?: string
    requiredReturnables?: string[]
    documentOrder?: string[]
}

export const tenders = pgTable(
    'tenders',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        companyId: integer('company_id').references(() => companyProfiles.id, { onDelete: 'set null' }),
        title: text('title').notNull(),
        referenceNumber: text('reference_number').default(''),
        issuingOrganization: text('issuing_organization').default(''),
        category: text('category').default('services'),
        closingDate: text('closing_date').default(''),
        briefingDate: text('briefing_date').default(''),
        briefingVenue: text('briefing_venue').default(''),
        submissionMethod: text('submission_method').default(''),
        estimatedValue: text('estimated_value').default(''),
        status: text('status').notNull().default('uploaded'),
        processingProgress: integer('processing_progress').notNull().default(0),
        processingStage: text('processing_stage').default('queued'),
        extractionConfidence: real('extraction_confidence').default(0),
        metadata: jsonb('metadata').$type<TenderMetadataJson>().default({}),
        submissionChecklist: jsonb('submission_checklist').$type<boolean[]>().default([false, false, false, false]),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('tenders_user_idx').on(table.userId)]
)

export interface ParsedDocumentElements {
    pages: Array<{
        pageNumber: number
        text: string
        headings: string[]
        tables: Array<{ rows: string[][] }>
        checkboxes: Array<{ label: string; checked: boolean }>
        requiresManualReview: boolean
    }>
    acroFormFields: Array<{ name: string; type: string; value?: string }>
    usedOcr: boolean
}

export const tenderFiles = pgTable(
    'tender_files',
    {
        id: serial('id').primaryKey(),
        tenderId: integer('tender_id')
            .notNull()
            .references(() => tenders.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        fileName: text('file_name').notNull(),
        mimeType: text('mime_type').notNull(),
        fileSize: integer('file_size').notNull().default(0),
        storageKey: text('storage_key').notNull(),
        parseStatus: text('parse_status').notNull().default('pending'),
        pageCount: integer('page_count').notNull().default(0),
        extractionConfidence: real('extraction_confidence').notNull().default(0),
        requiresManualReview: boolean('requires_manual_review').notNull().default(false),
        reviewNotes: text('review_notes').default(''),
        parsedElements: jsonb('parsed_elements').$type<ParsedDocumentElements>(),
        extractedText: text('extracted_text').default(''),
        errorMessage: text('error_message'),
        createdAt: timestamp('created_at').defaultNow().notNull()
    },
    (table) => [index('tender_files_tender_idx').on(table.tenderId)]
)

export interface TenderBriefingJson {
    tenderSummary: string
    keyDates: Array<{ label: string; date: string; sourcePage?: number }>
    mandatoryBriefingSession: {
        required: boolean
        date?: string
        venue?: string
        sourcePage?: number
    }
    submissionInstructions: string[]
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

export interface EvaluationCriteriaJson {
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

export interface RequiredReturnableItem {
    formCode: string
    name: string
    mandatory: boolean
    orderIndex: number
    sourcePage?: number
    status: 'ready' | 'needs_review' | 'missing_info'
}

export const tenderAnalyses = pgTable(
    'tender_analyses',
    {
        id: serial('id').primaryKey(),
        tenderId: integer('tender_id')
            .notNull()
            .unique()
            .references(() => tenders.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        status: text('status').notNull().default('pending'),
        model: text('model').default('gemini-4-hydrogen'),
        winProbability: integer('win_probability').default(0),
        winFactors: jsonb('win_factors').$type<Array<{ factor: string; impact: number; note?: string }>>().default([]),
        briefing: jsonb('briefing').$type<TenderBriefingJson>(),
        mandatoryRequirements: jsonb('mandatory_requirements').$type<MandatoryRequirementItem[]>().default([]),
        disqualificationRedFlags: jsonb('disqualification_red_flags').$type<DisqualificationFlagItem[]>().default([]),
        evaluationCriteria: jsonb('evaluation_criteria').$type<EvaluationCriteriaJson>(),
        strategicAdvice: jsonb('strategic_advice').$type<StrategicAdviceItem[]>().default([]),
        requiredReturnables: jsonb('required_returnables').$type<RequiredReturnableItem[]>().default([]),
        coverageSummary: jsonb('coverage_summary').$type<{
            required: number
            present: number
            expired: number
            missing: number
        }>(),
        errorMessage: text('error_message'),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('tender_analyses_tender_idx').on(table.tenderId)]
)

export const tenderFormFields = pgTable(
    'tender_form_fields',
    {
        id: serial('id').primaryKey(),
        tenderId: integer('tender_id')
            .notNull()
            .references(() => tenders.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        formType: text('form_type').notNull(),
        formLabel: text('form_label').notNull(),
        fieldKey: text('field_key').notNull(),
        label: text('label').notNull(),
        fieldOrder: integer('field_order').notNull().default(0),
        value: text('value').default(''),
        aiSuggestedValue: text('ai_suggested_value').default(''),
        source: text('source').default('vault:profile'),
        sourceDocument: text('source_document').default(''),
        sourcePage: integer('source_page'),
        originalSnippet: text('original_snippet').default(''),
        confidence: real('confidence').notNull().default(0),
        mandatory: boolean('mandatory').notNull().default(true),
        status: text('status').notNull().default('missing'),
        approvedBy: text('approved_by'),
        approvedAt: timestamp('approved_at'),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('tender_form_fields_tender_idx').on(table.tenderId)]
)

export interface ExportManifestItem {
    order: number
    fileName: string
    formType: string
    status: 'ready' | 'incomplete' | 'warning'
    notes?: string
}

export const tenderExports = pgTable(
    'tender_exports',
    {
        id: serial('id').primaryKey(),
        tenderId: integer('tender_id')
            .notNull()
            .references(() => tenders.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        status: text('status').notNull().default('ready'),
        exportFormat: text('export_format').notNull().default('zip'),
        fileName: text('file_name').notNull(),
        storageKey: text('storage_key').notNull(),
        manifest: jsonb('manifest').$type<ExportManifestItem[]>().default([]),
        preSubmissionChecklist: jsonb('pre_submission_checklist')
            .$type<Array<{ item: string; passed: boolean; severity: 'blocker' | 'warning' | 'ok'; detail?: string }>>()
            .default([]),
        createdAt: timestamp('created_at').defaultNow().notNull()
    },
    (table) => [index('tender_exports_tender_idx').on(table.tenderId)]
)

export const auditLogs = pgTable(
    'audit_logs',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        entityType: text('entity_type').notNull(),
        entityId: text('entity_id').notNull(),
        action: text('action').notNull(),
        actorEmail: text('actor_email').notNull(),
        details: jsonb('details').$type<Record<string, unknown>>().default({}),
        createdAt: timestamp('created_at').defaultNow().notNull()
    },
    (table) => [index('audit_logs_user_idx').on(table.userId), index('audit_logs_entity_idx').on(table.entityType, table.entityId)]
)

export const chatflows = pgTable(
    'chatflows',
    {
        id: text('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        type: text('type').notNull().default('AGENTFLOW'),
        flowData: text('flow_data').notNull(),
        deployed: boolean('deployed').notNull().default(false),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('chatflows_user_idx').on(table.userId)]
)

// ── Tenderpreneur Automation Suite Tables ─────────────────────────────────────

export interface FitReasonItem {
    criterion: string
    matched: boolean
    scoreDelta: number
    detail: string
}

export const discoveredTenders = pgTable(
    'discovered_tenders',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        externalId: text('external_id').default(''),
        sourcePortal: text('source_portal').notNull().default('eTenders'),
        title: text('title').notNull(),
        referenceNumber: text('reference_number').notNull(),
        dedupKey: text('dedup_key').notNull(),
        buyer: text('buyer').notNull(),
        sector: text('sector').notNull().default('ICT & Digital'),
        province: text('province').notNull().default('National'),
        tenderType: text('tender_type').notNull().default('RFP'),
        cidbRequired: text('cidb_required').default(''),
        estimatedValue: text('estimated_value').default(''),
        closingDate: text('closing_date').notNull(),
        briefingDate: text('briefing_date').default(''),
        publishedDate: text('published_date').default(''),
        summary: text('summary').default(''),
        sourceUrl: text('source_url').default(''),
        amendmentStatus: text('amendment_status').notNull().default('original'),
        amendmentNotes: text('amendment_notes').default(''),
        fitScore: integer('fit_score').notNull().default(0),
        fitReasoning: jsonb('fit_reasoning').$type<FitReasonItem[]>().default([]),
        bookmarked: boolean('bookmarked').notNull().default(false),
        importedTenderId: integer('imported_tender_id').references(() => tenders.id, { onDelete: 'set null' }),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [
        index('discovered_tenders_user_idx').on(table.userId),
        index('discovered_tenders_dedup_idx').on(table.userId, table.dedupKey)
    ]
)

export const discoverySavedSearches = pgTable(
    'discovery_saved_searches',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        keywords: text('keywords').default(''),
        sectors: jsonb('sectors').$type<string[]>().default([]),
        provinces: jsonb('provinces').$type<string[]>().default([]),
        minCidb: text('min_cidb').default(''),
        channels: jsonb('channels').$type<string[]>().default(['in_app', 'email']),
        digestFrequency: text('digest_frequency').notNull().default('daily'),
        active: boolean('active').notNull().default(true),
        createdAt: timestamp('created_at').defaultNow().notNull()
    },
    (table) => [index('discovery_saved_searches_user_idx').on(table.userId)]
)

export const complianceTasks = pgTable(
    'compliance_tasks',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        documentId: integer('document_id').references(() => companyDocuments.id, { onDelete: 'cascade' }),
        tenderId: integer('tender_id').references(() => tenders.id, { onDelete: 'cascade' }),
        category: text('category').notNull(),
        title: text('title').notNull(),
        ownerEmail: text('owner_email').notNull(),
        dueDate: text('due_date').default(''),
        expiryDate: text('expiry_date').default(''),
        severity: text('severity').notNull().default('warning'),
        status: text('status').notNull().default('open'),
        evidenceNotes: text('evidence_notes').default(''),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('compliance_tasks_user_idx').on(table.userId)]
)

export interface ProposalEvidenceLink {
    sourceTitle: string
    sourceType: string
    excerpt: string
}

export const proposalLibrarySections = pgTable(
    'proposal_library_sections',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        tenderId: integer('tender_id').references(() => tenders.id, { onDelete: 'set null' }),
        sectionType: text('section_type').notNull(),
        title: text('title').notNull(),
        buyerProfile: text('buyer_profile').notNull().default('government'),
        content: text('content').notNull(),
        evidenceLinks: jsonb('evidence_links').$type<ProposalEvidenceLink[]>().default([]),
        confidence: real('confidence').notNull().default(0.85),
        status: text('status').notNull().default('draft'),
        approvedBy: text('approved_by'),
        approvedAt: timestamp('approved_at'),
        version: integer('version').notNull().default(1),
        staleReason: text('stale_reason').default(''),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('proposal_library_user_idx').on(table.userId), index('proposal_library_tender_idx').on(table.tenderId)]
)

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

export interface PricingValidationIssue {
    severity: 'error' | 'warning'
    lineId?: string
    message: string
}

export interface PricingScenario {
    name: string
    deliveryModel: string
    marginPercent: number
    overheadPercent: number
    totalExclVat: number
    totalInclVat: number
    notes: string
}

export interface BidNoBidAdvice {
    verdict: 'bid' | 'conditional_bid' | 'no_bid'
    score: number
    marginHealth: string
    capacityFit: string
    complianceRisk: string
    rationale: string[]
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

export const tenderPricingSchedules = pgTable(
    'tender_pricing_schedules',
    {
        id: serial('id').primaryKey(),
        tenderId: integer('tender_id')
            .notNull()
            .unique()
            .references(() => tenders.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        currency: text('currency').notNull().default('ZAR'),
        vatRate: real('vat_rate').notNull().default(15),
        overheadPercent: real('overhead_percent').notNull().default(10),
        targetMarginPercent: real('target_margin_percent').notNull().default(18),
        lineItems: jsonb('line_items').$type<PricingLineItem[]>().default([]),
        quotations: jsonb('quotations').$type<PricingQuotationItem[]>().default([]),
        subtotal: real('subtotal').notNull().default(0),
        vatAmount: real('vat_amount').notNull().default(0),
        grandTotal: real('grand_total').notNull().default(0),
        validationIssues: jsonb('validation_issues').$type<PricingValidationIssue[]>().default([]),
        scenarios: jsonb('scenarios').$type<PricingScenario[]>().default([]),
        paymentTerms: text('payment_terms').default('30 days from valid tax invoice'),
        cashflowNotes: text('cashflow_notes').default(''),
        bidNoBidRecommendation: jsonb('bid_no_bid_recommendation').$type<BidNoBidAdvice>(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('pricing_schedules_tender_idx').on(table.tenderId)]
)

export const jvConsortiums = pgTable(
    'jv_consortiums',
    {
        id: serial('id').primaryKey(),
        tenderId: integer('tender_id')
            .notNull()
            .unique()
            .references(() => tenders.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        leadPartnerName: text('lead_partner_name').default(''),
        agreementStatus: text('agreement_status').notNull().default('drafting'),
        notes: text('notes').default(''),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('jv_consortiums_tender_idx').on(table.tenderId)]
)

export const jvPartners = pgTable(
    'jv_partners',
    {
        id: serial('id').primaryKey(),
        consortiumId: integer('consortium_id')
            .notNull()
            .references(() => jvConsortiums.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        companyName: text('company_name').notNull(),
        registrationNumber: text('registration_number').default(''),
        role: text('role').notNull().default('partner'),
        workSharePercent: real('work_share_percent').notNull().default(0),
        csdNumber: text('csd_number').default(''),
        csdStatus: text('csd_status').default('pending'),
        taxPinStatus: text('tax_pin_status').default('pending'),
        bbbeeLevel: text('bbbee_level').default(''),
        cidbGrading: text('cidb_grading').default(''),
        insuranceStatus: text('insurance_status').default('pending'),
        signatoryName: text('signatory_name').default(''),
        signatoryEmail: text('signatory_email').default(''),
        deliverables: text('deliverables').default(''),
        outstandingDocs: jsonb('outstanding_docs').$type<string[]>().default([]),
        approvalStatus: text('approval_status').notNull().default('pending'),
        shareToken: text('share_token').notNull(),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('jv_partners_consortium_idx').on(table.consortiumId)]
)

export const tenderDeadlines = pgTable(
    'tender_deadlines',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        tenderId: integer('tender_id').references(() => tenders.id, { onDelete: 'cascade' }),
        title: text('title').notNull(),
        eventType: text('event_type').notNull().default('closing'),
        dueAt: timestamp('due_at').notNull(),
        ownerEmail: text('owner_email').notNull(),
        locationOrUrl: text('location_or_url').default(''),
        mandatory: boolean('mandatory').notNull().default(true),
        status: text('status').notNull().default('upcoming'),
        reminderChannels: jsonb('reminder_channels').$type<string[]>().default(['in_app', 'email']),
        notes: text('notes').default(''),
        createdAt: timestamp('created_at').defaultNow().notNull()
    },
    (table) => [index('tender_deadlines_user_idx').on(table.userId)]
)

export const tenderSubmissions = pgTable(
    'tender_submissions',
    {
        id: serial('id').primaryKey(),
        tenderId: integer('tender_id')
            .notNull()
            .references(() => tenders.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        portalName: text('portal_name').notNull(),
        submissionMethod: text('submission_method').notNull().default('Electronic Portal Upload'),
        packExportId: integer('pack_export_id').references(() => tenderExports.id, { onDelete: 'set null' }),
        fileCount: integer('file_count').notNull().default(0),
        totalSizeBytes: integer('total_size_bytes').notNull().default(0),
        namingValid: boolean('naming_valid').notNull().default(false),
        sizeValid: boolean('size_valid').notNull().default(false),
        orderValid: boolean('order_valid').notNull().default(false),
        receiptReference: text('receipt_reference').default(''),
        submittedBy: text('submitted_by').default(''),
        submittedAt: timestamp('submitted_at'),
        status: text('status').notNull().default('prepared'),
        notes: text('notes').default(''),
        createdAt: timestamp('created_at').defaultNow().notNull()
    },
    (table) => [index('tender_submissions_tender_idx').on(table.tenderId)]
)

export const tenderOutcomes = pgTable(
    'tender_outcomes',
    {
        id: serial('id').primaryKey(),
        tenderId: integer('tender_id')
            .notNull()
            .unique()
            .references(() => tenders.id, { onDelete: 'cascade' }),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        outcome: text('outcome').notNull().default('pending'),
        buyer: text('buyer').default(''),
        sector: text('sector').default(''),
        tenderType: text('tender_type').default('RFP'),
        awardValue: real('award_value'),
        ourBidAmount: real('our_bid_amount'),
        winningBidAmount: real('winning_bid_amount'),
        winningBidder: text('winning_bidder').default(''),
        functionalityScore: real('functionality_score'),
        priceScore: real('price_score'),
        bbbeeScore: real('bbbee_score'),
        disqualificationReason: text('disqualification_reason').default(''),
        lessonsLearned: text('lessons_learned').default(''),
        weakSections: jsonb('weak_sections').$type<string[]>().default([]),
        awardDate: text('award_date').default(''),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('tender_outcomes_user_idx').on(table.userId)]
)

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

export const safetyFiles = pgTable(
    'safety_files',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        companyId: integer('company_id').references(() => companyProfiles.id, { onDelete: 'cascade' }),
        tenderId: integer('tender_id').references(() => tenders.id, { onDelete: 'set null' }),
        title: text('title').notNull(),
        clientName: text('client_name').default(''),
        siteLocation: text('site_location').default(''),
        contractorName: text('contractor_name').default(''),
        projectScope: text('project_scope').default(''),
        sections: jsonb('sections').$type<SafetyFileSectionItem[]>().default([]),
        hazards: jsonb('hazards').$type<SafetyHazardItem[]>().default([]),
        appointments: jsonb('appointments').$type<SafetyAppointmentItem[]>().default([]),
        status: text('status').notNull().default('draft'),
        createdAt: timestamp('created_at').defaultNow().notNull(),
        updatedAt: timestamp('updated_at').defaultNow().notNull()
    },
    (table) => [index('safety_files_user_idx').on(table.userId), index('safety_files_tender_idx').on(table.tenderId)]
)

export const notifications = pgTable(
    'notifications',
    {
        id: serial('id').primaryKey(),
        userId: text('user_id')
            .notNull()
            .references(() => users.uid, { onDelete: 'cascade' }),
        category: text('category').notNull().default('compliance'),
        severity: text('severity').notNull().default('info'),
        title: text('title').notNull(),
        message: text('message').notNull(),
        channel: text('channel').notNull().default('in_app'),
        read: boolean('read').notNull().default(false),
        actionRoute: text('action_route').default(''),
        createdAt: timestamp('created_at').defaultNow().notNull()
    },
    (table) => [index('notifications_user_idx').on(table.userId)]
)

export const usersRelations = relations(users, ({ many }) => ({
    companyProfiles: many(companyProfiles),
    companyDocuments: many(companyDocuments),
    tenders: many(tenders),
    auditLogs: many(auditLogs),
    chatflows: many(chatflows),
    discoveredTenders: many(discoveredTenders),
    complianceTasks: many(complianceTasks),
    proposalLibrarySections: many(proposalLibrarySections),
    tenderDeadlines: many(tenderDeadlines),
    tenderOutcomes: many(tenderOutcomes),
    notifications: many(notifications)
}))

export const tendersRelations = relations(tenders, ({ one, many }) => ({
    owner: one(users, { fields: [tenders.userId], references: [users.uid] }),
    files: many(tenderFiles),
    analysis: one(tenderAnalyses),
    formFields: many(tenderFormFields),
    exports: many(tenderExports),
    pricingSchedule: one(tenderPricingSchedules),
    jvConsortium: one(jvConsortiums),
    submissions: many(tenderSubmissions),
    outcome: one(tenderOutcomes)
}))
