#!/usr/bin/env node
/**
 * GWAS Catalog MCP Server
 * Single-tool server providing access to the NHGRI-EBI GWAS Catalog
 * for genome-wide association study data.
 */
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, } from '@modelcontextprotocol/sdk/types.js';
import axios from 'axios';
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function txt(data) {
    return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
}
function err(msg) {
    return {
        content: [{ type: 'text', text: JSON.stringify({ error: msg }) }],
        isError: true,
    };
}
// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------
const BASE_URL = 'https://www.ebi.ac.uk/gwas/rest/api/v2';
const api = axios.create({
    baseURL: BASE_URL,
    timeout: 30000,
    headers: {
        Accept: 'application/json',
        'User-Agent': 'GWAS-MCP-Server/1.0.0',
    },
});
function required(args, key) {
    const value = args[key];
    if (typeof value !== 'string' || !value.trim())
        throw new Error(key + ' is required');
    return value.trim();
}
async function list(resource, params, key = resource.replaceAll('-', '_')) {
    const { data } = await api.get('/' + resource, { params });
    const page = data?.page;
    const empty = page?.totalElements === 0 || page?.number >= page?.totalPages;
    const rows = data?._embedded?.[key] ?? (empty ? [] : undefined);
    if (!Array.isArray(rows) || !Number.isInteger(page?.totalElements) ||
        !Number.isInteger(page.number) || !Number.isInteger(page.totalPages)) {
        throw new Error('Invalid GWAS Catalog response for ' + resource);
    }
    if (page.number === 0 && page.totalElements > 0 && !rows.length)
        throw new Error('Incomplete GWAS Catalog first page');
    return { rows, total: page.totalElements, page: page.number, totalPages: page.totalPages };
}
// Preserve the MCP field names while reading the Catalog v2 snake_case payload.
function association(a) {
    return {
        associationId: a.association_id, studyGWASCatalogId: a.accession_id, pubmedId: a.pubmed_id,
        riskFrequency: a.risk_frequency, pvalueMantissa: a.pvalue_mantissa, pvalueExponent: a.pvalue_exponent,
        pvalue: a.pvalue_mantissa != null && a.pvalue_exponent != null
            ? String(a.pvalue_mantissa) + 'e' + a.pvalue_exponent : a.p_value ?? null,
        orPerCopyNum: a.or_per_copy_num, beta: a.beta, range: a.range, standardError: a.standard_error,
        snpInteraction: a.snp_interaction, multiSnpHaplotype: a.multi_snp_haplotype,
        mappedGenes: a.mapped_genes, reportedTrait: a.reported_trait, efoTraits: a.efo_traits,
        locations: a.locations, alleles: a.snp_allele,
    };
}
function study(row) {
    if (!row?.accession_id)
        throw new Error('Missing GWAS study accession');
    return {
        accessionId: row.accession_id, pubmedId: row.pubmed_id, initialSampleSize: row.initial_sample_size,
        replicateSampleSize: row.replication_sample_size, diseaseTrait: row.disease_trait,
        genotypingTechnologies: row.genotyping_technologies, fullPvalueSet: row.full_summary_stats_available,
        discoveryAncestry: row.discovery_ancestry, replicationAncestry: row.replication_ancestry,
        efoTraits: row.efo_traits, userRequested: row.user_requested,
    };
}
async function associations(args, filters, context = {}) {
    const { rows, ...meta } = await list('associations', {
        ...filters, page: args.page ?? 0, size: args.size ?? 20,
    });
    return txt({ ...context, ...meta, associations: rows.map(association) });
}
async function searchAssociations(args) {
    if (!args.query && !args.pubmed_id)
        return err('Either query or pubmed_id is required');
    return associations(args, { efo_trait: args.query, pubmed_id: args.pubmed_id });
}
async function getVariant(args) {
    const id = required(args, 'rs_id');
    const { data } = await api.get('/single-nucleotide-polymorphisms/' + encodeURIComponent(id));
    if (!data?.rs_id)
        return err('Missing GWAS variant identifier');
    return txt({
        rsId: data.rs_id, merged: data.merged, lastUpdateDate: data.last_update_date,
        minorAllele: data.minor_allele, mappedGenes: data.mapped_genes, locations: data.locations,
    });
}
async function searchByTrait(args) {
    const trait = required(args, 'trait');
    const { rows } = await list('efo-traits', { efo_trait: trait, page: 0, size: 10 });
    const matchingTraits = rows.map(t => ({ trait: t.efo_trait, shortForm: t.efo_id, uri: t.uri }));
    if (!rows.length)
        return txt({ matchingTraits, total: 0, associations: [] });
    const selected = rows.find(t => t.efo_trait?.toLowerCase() === trait.toLowerCase()) ?? rows[0];
    if (!selected.efo_id)
        return err('Missing GWAS trait identifier');
    return associations(args, { efo_id: selected.efo_id }, {
        matchingTraits, selectedTrait: selected.efo_trait, efoId: selected.efo_id,
    });
}
async function getStudy(args) {
    const id = required(args, 'study_id');
    const { data } = await api.get('/studies/' + encodeURIComponent(id));
    return txt(study(data));
}
async function searchStudies(args) {
    const { rows, ...meta } = await list('studies', {
        disease_trait: required(args, 'disease_trait'), page: args.page ?? 0, size: args.size ?? 20,
    });
    return txt({ ...meta, studies: rows.map(study) });
}
async function getRegionAssociations(args) {
    const chromosome = required(args, 'chromosome');
    const { start, end } = args;
    if (typeof start !== 'number' || typeof end !== 'number' || start > end) {
        return err('Expected start and end in ascending order');
    }
    // V2 exposes position filters on SNPs only. Keep fan-out bounded and
    // distinguish variant pagination from truncated association lists.
    const size = args.size ?? 20;
    if (size > 20)
        return err('Regional requests support up to 20 variants per page');
    const { rows, ...meta } = await list('single-nucleotide-polymorphisms', {
        chromosome, bp_start: start, bp_end: end, page: args.page ?? 0, size,
    }, 'snps');
    const records = new Map();
    const truncatedVariants = [];
    for (const snp of rows) {
        if (!snp.rs_id)
            return err('Missing regional variant identifier');
        const batch = await list('associations', { rs_id: snp.rs_id, page: 0, size: 20 });
        if (batch.total > batch.rows.length)
            truncatedVariants.push(snp.rs_id);
        for (const item of batch.rows) {
            if (item.association_id == null)
                return err('Missing GWAS association identifier');
            records.set(item.association_id, association(item));
        }
    }
    return txt({
        region: chromosome + ':' + start + '-' + end, variantPage: meta,
        truncatedVariants, associations: [...records.values()], returned: records.size,
    });
}
async function searchGenes(args) {
    const gene = required(args, 'gene');
    const { data } = await api.get('/genes/' + encodeURIComponent(gene));
    if (!data?.gene_name)
        return err('Missing GWAS gene name');
    return txt({
        geneName: data.gene_name, entrezGeneIds: data.entrez_gene_ids, ensemblGeneIds: data.ensembl_gene_ids,
        description: data.gene_description, location: data.location, biotype: data.biotype,
    });
}
// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------
const METHODS = [
    'search_associations',
    'get_variant',
    'get_variant_associations',
    'search_by_trait',
    'get_study',
    'search_studies',
    'get_gene_associations',
    'get_region_associations',
    'get_trait_associations',
    'search_genes',
];
const server = new Server({ name: 'gwas-server', version: '1.0.0' }, { capabilities: { tools: {} } });
const catalog = {
    tools: [
        {
            name: 'gwas_data',
            description: 'Query the NHGRI-EBI GWAS Catalog for genome-wide association study data including SNP associations, variants, traits, studies, and gene-level results. Choose a method and supply its parameters.',
            inputSchema: {
                type: 'object',
                properties: {
                    method: {
                        type: 'string',
                        enum: METHODS,
                        description: [
                            'search_associations - Search associations by query term or PubMed ID',
                            'get_variant - Get variant info by rs ID (e.g., rs7329174)',
                            'get_variant_associations - Get all associations for a variant by rs ID',
                            'search_by_trait - Search EFO traits by term and get associations for the top match',
                            'get_study - Get study details by GCST accession ID (e.g., GCST000001)',
                            'search_studies - Search studies by disease trait name',
                            'get_gene_associations - Get all GWAS associations for a gene',
                            'get_region_associations - Get associations by variant page. Use get_variant_associations for IDs in truncatedVariants.',
                            'get_trait_associations - Get all associations for an EFO trait ID (e.g., EFO_0001645)',
                            'search_genes - Get gene info including genomic context',
                        ].join('\n'),
                    },
                    query: {
                        type: 'string', pattern: '\\S',
                        description: 'Search term for search_associations (EFO trait name).',
                    },
                    pubmed_id: {
                        type: 'string', pattern: '\\S',
                        description: 'PubMed ID for search_associations (e.g., 25533513).',
                    },
                    rs_id: {
                        type: 'string', pattern: '\\S',
                        description: 'SNP rs ID for get_variant and get_variant_associations (e.g., rs7329174).',
                    },
                    trait: {
                        type: 'string', pattern: '\\S',
                        description: 'Trait/disease term for search_by_trait (e.g., "type 2 diabetes").',
                    },
                    study_id: {
                        type: 'string', pattern: '\\S',
                        description: 'GWAS Catalog study accession for get_study (e.g., GCST000001).',
                    },
                    disease_trait: {
                        type: 'string', pattern: '\\S',
                        description: 'Disease trait name for search_studies (e.g., "Crohn\'s disease").',
                    },
                    gene: {
                        type: 'string', pattern: '\\S',
                        description: 'Gene symbol for get_gene_associations and search_genes (e.g., BRCA1, TP53).',
                    },
                    chromosome: {
                        type: 'string', pattern: '\\S',
                        description: 'Chromosome number for get_region_associations (e.g., "6").',
                    },
                    start: {
                        type: 'integer', minimum: 1,
                        description: 'Start position for get_region_associations (e.g., 25000000).',
                    },
                    end: {
                        type: 'integer', minimum: 1,
                        description: 'End position for get_region_associations (e.g., 35000000).',
                    },
                    efo_id: {
                        type: 'string', pattern: '\\S',
                        description: 'EFO trait ID for get_trait_associations (e.g., EFO_0001645).',
                    },
                    page: {
                        type: 'integer', minimum: 0,
                        description: 'Page number for paginated results (0-indexed, default: 0).',
                    },
                    size: {
                        type: 'integer', minimum: 1, maximum: 500,
                        description: 'Page size (default 20). For regions, pages contain up to 20 variants with up to 20 associations each.',
                    },
                },
                required: ['method'],
                additionalProperties: false,
            },
        },
    ],
};
const validate = new AjvJsonSchemaValidator().getValidator(catalog.tools[0].inputSchema);
server.setRequestHandler(ListToolsRequestSchema, async () => catalog);
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name !== 'gwas_data') {
        return err(`Unknown tool: ${request.params.name}`);
    }
    const args = (request.params.arguments ?? {});
    const check = validate(args);
    if (!check.valid)
        return err(check.errorMessage);
    const method = args.method;
    try {
        switch (method) {
            case 'search_associations':
                return await searchAssociations(args);
            case 'get_variant':
                return await getVariant(args);
            case 'get_variant_associations':
                return await associations(args, { rs_id: required(args, 'rs_id') }, { rsId: args.rs_id });
            case 'search_by_trait':
                return await searchByTrait(args);
            case 'get_study':
                return await getStudy(args);
            case 'search_studies':
                return await searchStudies(args);
            case 'get_gene_associations':
                return await associations(args, { mapped_gene: required(args, 'gene') }, { gene: args.gene });
            case 'get_region_associations':
                return await getRegionAssociations(args);
            case 'get_trait_associations':
                return await associations(args, { efo_id: required(args, 'efo_id') }, { efoId: args.efo_id });
            case 'search_genes':
                return await searchGenes(args);
            default:
                return err(`Unknown method: ${method}. Valid: ${METHODS.join(', ')}`);
        }
    }
    catch (e) {
        const axErr = e;
        if (axErr.response) {
            return err(`GWAS API ${axErr.response.status}: ${axErr.response.statusText}`);
        }
        return err(e instanceof Error ? e.message : String(e));
    }
});
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('GWAS Catalog MCP Server running on stdio');
}
main().catch((e) => {
    console.error('Server error:', e);
    process.exit(1);
});
