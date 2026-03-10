#!/usr/bin/env node
/**
 * GWAS Catalog MCP Server
 * Single-tool server providing access to the NHGRI-EBI GWAS Catalog
 * for genome-wide association study data.
 */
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
const BASE_URL = 'https://www.ebi.ac.uk/gwas/rest/api';
const api = axios.create({
    baseURL: BASE_URL,
    timeout: 30000,
    headers: {
        Accept: 'application/json',
        'User-Agent': 'GWAS-MCP-Server/1.0.0',
    },
});
/**
 * Extract results from HAL+JSON _embedded responses.
 * The GWAS API wraps collections in _embedded with a key that varies by endpoint.
 */
function extractEmbedded(data) {
    if (!data?._embedded)
        return [];
    const keys = Object.keys(data._embedded);
    if (keys.length === 0)
        return [];
    return data._embedded[keys[0]] || [];
}
/**
 * Extract pagination info from HAL+JSON page metadata.
 */
function extractPage(data) {
    if (!data?.page)
        return undefined;
    return {
        size: data.page.size,
        totalElements: data.page.totalElements,
        totalPages: data.page.totalPages,
        number: data.page.number,
    };
}
// ---------------------------------------------------------------------------
// Method handlers
// ---------------------------------------------------------------------------
async function searchAssociations(args) {
    const query = args.query;
    const pubmedId = args.pubmed_id;
    const page = args.page ?? 0;
    const size = args.size ?? 20;
    let res;
    if (pubmedId) {
        res = await api.get('/associations/search/findByPubmedId', {
            params: { pubmedId, page, size },
        });
    }
    else if (query) {
        res = await api.get('/associations', {
            params: { query, page, size },
        });
    }
    else {
        return err('Either query or pubmed_id is required');
    }
    const associations = extractEmbedded(res.data);
    const pageInfo = extractPage(res.data);
    return txt({
        total: pageInfo?.totalElements ?? associations.length,
        page: pageInfo?.number ?? 0,
        totalPages: pageInfo?.totalPages ?? 1,
        associations: associations.map((a) => ({
            riskFrequency: a.riskFrequency,
            pvalue: a.pvalueMantissa != null ? `${a.pvalueMantissa}e${a.pvalueExponent}` : null,
            pvalueMantissa: a.pvalueMantissa,
            pvalueExponent: a.pvalueExponent,
            orPerCopyNum: a.orPerCopyNum,
            betaNum: a.betaNum,
            betaUnit: a.betaUnit,
            betaDirection: a.betaDirection,
            range: a.range,
            standardError: a.standardError,
            description: a.description,
            snpInteraction: a.snpInteraction,
            multiSnpHaplotype: a.multiSnpHaplotype,
            studyGWASCatalogId: a._links?.study?.href?.match(/studies\/(GCST\d+)/)?.[1],
        })),
    });
}
async function getVariant(args) {
    const rsId = args.rs_id;
    if (!rsId)
        return err('rs_id is required');
    const res = await api.get(`/singleNucleotidePolymorphisms/${rsId}`);
    const snp = res.data;
    return txt({
        rsId: snp.rsId,
        merged: snp.merged,
        functionalClass: snp.functionalClass,
        lastUpdateDate: snp.lastUpdateDate,
        genomicContexts: snp.genomicContexts?.map((gc) => ({
            isIntergenic: gc.isIntergenic,
            isUpstream: gc.isUpstream,
            isDownstream: gc.isDownstream,
            distance: gc.distance,
            source: gc.source,
            mappingMethod: gc.mappingMethod,
            isClosestGene: gc.isClosestGene,
            gene: gc.gene?.geneName,
        })),
        locations: snp.locations?.map((loc) => ({
            chromosomeName: loc.chromosomeName,
            chromosomePosition: loc.chromosomePosition,
            region: loc.region?.name,
        })),
    });
}
async function getVariantAssociations(args) {
    const rsId = args.rs_id;
    if (!rsId)
        return err('rs_id is required');
    const page = args.page ?? 0;
    const size = args.size ?? 20;
    const res = await api.get(`/singleNucleotidePolymorphisms/${rsId}/associations`, {
        params: { page, size },
    });
    const associations = extractEmbedded(res.data);
    const pageInfo = extractPage(res.data);
    return txt({
        rsId,
        total: pageInfo?.totalElements ?? associations.length,
        page: pageInfo?.number ?? 0,
        totalPages: pageInfo?.totalPages ?? 1,
        associations: associations.map((a) => ({
            pvalue: a.pvalueMantissa != null ? `${a.pvalueMantissa}e${a.pvalueExponent}` : null,
            orPerCopyNum: a.orPerCopyNum,
            betaNum: a.betaNum,
            betaUnit: a.betaUnit,
            betaDirection: a.betaDirection,
            range: a.range,
            riskFrequency: a.riskFrequency,
            standardError: a.standardError,
        })),
    });
}
async function searchByTrait(args) {
    const trait = args.trait;
    if (!trait)
        return err('trait is required');
    const page = args.page ?? 0;
    const size = args.size ?? 20;
    // First find matching EFO traits
    const traitRes = await api.get('/efoTraits/search/findByTerm', {
        params: { term: trait, page: 0, size: 10 },
    });
    const traits = extractEmbedded(traitRes.data);
    if (traits.length === 0) {
        return txt({ message: `No EFO traits found matching "${trait}"`, traits: [] });
    }
    // For the first matching trait, get its associations
    const firstTrait = traits[0];
    const efoId = firstTrait._links?.self?.href?.match(/efoTraits\/([^/]+)/)?.[1];
    let associations = [];
    let pageInfo;
    if (efoId) {
        const assocRes = await api.get(`/efoTraits/${efoId}/associations`, {
            params: { page, size },
        });
        associations = extractEmbedded(assocRes.data);
        pageInfo = extractPage(assocRes.data);
    }
    return txt({
        matchingTraits: traits.map((t) => ({
            trait: t.trait,
            shortForm: t.shortForm,
            uri: t.uri,
        })),
        selectedTrait: firstTrait.trait,
        efoId,
        total: pageInfo?.totalElements ?? associations.length,
        page: pageInfo?.number ?? 0,
        totalPages: pageInfo?.totalPages ?? 1,
        associations: associations.map((a) => ({
            pvalue: a.pvalueMantissa != null ? `${a.pvalueMantissa}e${a.pvalueExponent}` : null,
            orPerCopyNum: a.orPerCopyNum,
            betaNum: a.betaNum,
            betaUnit: a.betaUnit,
            betaDirection: a.betaDirection,
            range: a.range,
            riskFrequency: a.riskFrequency,
        })),
    });
}
async function getStudy(args) {
    const studyId = args.study_id;
    if (!studyId)
        return err('study_id is required (e.g., GCST000001)');
    const res = await api.get(`/studies/${studyId}`);
    const study = res.data;
    return txt({
        accessionId: study.accessionId,
        fullPvalueSet: study.fullPvalueSet,
        publicationDate: study.publicationDate,
        publicationTitle: study.publicationInfo?.title,
        author: study.publicationInfo?.author?.fullname,
        publication: study.publicationInfo?.publication,
        pubmedId: study.publicationInfo?.pubmedId,
        initialSampleSize: study.initialSampleSize,
        replicateSampleSize: study.replicateSampleSize,
        ancestralGroups: study.ancestralGroups,
        genotypingTechnologies: study.genotypingTechnologies?.map((g) => g.genotypingTechnology),
        diseaseTrait: study.diseaseTrait?.trait,
        studyDesignComment: study.studyDesignComment,
        userRequested: study.userRequested,
    });
}
async function searchStudies(args) {
    const diseaseTrait = args.disease_trait;
    if (!diseaseTrait)
        return err('disease_trait is required');
    const page = args.page ?? 0;
    const size = args.size ?? 20;
    const res = await api.get('/studies/search/findByDiseaseTrait', {
        params: { diseaseTrait, page, size },
    });
    const studies = extractEmbedded(res.data);
    const pageInfo = extractPage(res.data);
    return txt({
        total: pageInfo?.totalElements ?? studies.length,
        page: pageInfo?.number ?? 0,
        totalPages: pageInfo?.totalPages ?? 1,
        studies: studies.map((s) => ({
            accessionId: s.accessionId,
            publicationDate: s.publicationDate,
            publicationTitle: s.publicationInfo?.title,
            author: s.publicationInfo?.author?.fullname,
            pubmedId: s.publicationInfo?.pubmedId,
            initialSampleSize: s.initialSampleSize,
            diseaseTrait: s.diseaseTrait?.trait,
            genotypingTechnologies: s.genotypingTechnologies?.map((g) => g.genotypingTechnology),
        })),
    });
}
async function getGeneAssociations(args) {
    const gene = args.gene;
    if (!gene)
        return err('gene is required');
    const page = args.page ?? 0;
    const size = args.size ?? 20;
    const res = await api.get('/associations/search/findByGene', {
        params: { geneName: gene, page, size },
    });
    const associations = extractEmbedded(res.data);
    const pageInfo = extractPage(res.data);
    return txt({
        gene,
        total: pageInfo?.totalElements ?? associations.length,
        page: pageInfo?.number ?? 0,
        totalPages: pageInfo?.totalPages ?? 1,
        associations: associations.map((a) => ({
            pvalue: a.pvalueMantissa != null ? `${a.pvalueMantissa}e${a.pvalueExponent}` : null,
            pvalueMantissa: a.pvalueMantissa,
            pvalueExponent: a.pvalueExponent,
            orPerCopyNum: a.orPerCopyNum,
            betaNum: a.betaNum,
            betaUnit: a.betaUnit,
            betaDirection: a.betaDirection,
            range: a.range,
            riskFrequency: a.riskFrequency,
            standardError: a.standardError,
            description: a.description,
        })),
    });
}
async function getRegionAssociations(args) {
    const chromosome = args.chromosome;
    const start = args.start;
    const end = args.end;
    if (!chromosome || start == null || end == null) {
        return err('chromosome, start, and end are required (e.g., chromosome: "6", start: 25000000, end: 35000000)');
    }
    const region = `${chromosome}:${start}-${end}`;
    const page = args.page ?? 0;
    const size = args.size ?? 20;
    const res = await api.get('/associations/search/findByRegion', {
        params: { region, page, size },
    });
    const associations = extractEmbedded(res.data);
    const pageInfo = extractPage(res.data);
    return txt({
        region,
        total: pageInfo?.totalElements ?? associations.length,
        page: pageInfo?.number ?? 0,
        totalPages: pageInfo?.totalPages ?? 1,
        associations: associations.map((a) => ({
            pvalue: a.pvalueMantissa != null ? `${a.pvalueMantissa}e${a.pvalueExponent}` : null,
            pvalueMantissa: a.pvalueMantissa,
            pvalueExponent: a.pvalueExponent,
            orPerCopyNum: a.orPerCopyNum,
            betaNum: a.betaNum,
            betaUnit: a.betaUnit,
            betaDirection: a.betaDirection,
            range: a.range,
            riskFrequency: a.riskFrequency,
            standardError: a.standardError,
            description: a.description,
        })),
    });
}
async function getTraitAssociations(args) {
    const efoId = args.efo_id;
    if (!efoId)
        return err('efo_id is required (e.g., EFO_0001645)');
    const page = args.page ?? 0;
    const size = args.size ?? 20;
    const res = await api.get(`/efoTraits/${efoId}/associations`, {
        params: { page, size },
    });
    const associations = extractEmbedded(res.data);
    const pageInfo = extractPage(res.data);
    return txt({
        efoId,
        total: pageInfo?.totalElements ?? associations.length,
        page: pageInfo?.number ?? 0,
        totalPages: pageInfo?.totalPages ?? 1,
        associations: associations.map((a) => ({
            pvalue: a.pvalueMantissa != null ? `${a.pvalueMantissa}e${a.pvalueExponent}` : null,
            pvalueMantissa: a.pvalueMantissa,
            pvalueExponent: a.pvalueExponent,
            orPerCopyNum: a.orPerCopyNum,
            betaNum: a.betaNum,
            betaUnit: a.betaUnit,
            betaDirection: a.betaDirection,
            range: a.range,
            riskFrequency: a.riskFrequency,
            standardError: a.standardError,
            description: a.description,
        })),
    });
}
async function searchGenes(args) {
    const gene = args.gene;
    if (!gene)
        return err('gene is required');
    const res = await api.get(`/genes/${gene}`);
    const geneData = res.data;
    return txt({
        geneName: geneData.geneName,
        entrezGeneIds: geneData.entrezGeneIds,
        ensemblGeneIds: geneData.ensemblGeneIds,
        genomicContexts: geneData.genomicContexts?.map((gc) => ({
            isIntergenic: gc.isIntergenic,
            isUpstream: gc.isUpstream,
            isDownstream: gc.isDownstream,
            distance: gc.distance,
            source: gc.source,
            mappingMethod: gc.mappingMethod,
            isClosestGene: gc.isClosestGene,
            location: gc.location ? {
                chromosomeName: gc.location.chromosomeName,
                chromosomePosition: gc.location.chromosomePosition,
                region: gc.location.region?.name,
            } : undefined,
        })),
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
server.setRequestHandler(ListToolsRequestSchema, async () => ({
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
                            'get_region_associations - Get associations in a genomic region (chr:start-end)',
                            'get_trait_associations - Get all associations for an EFO trait ID (e.g., EFO_0001645)',
                            'search_genes - Get gene info including genomic context',
                        ].join('\n'),
                    },
                    query: {
                        type: 'string',
                        description: 'Search term for search_associations (trait, disease, or general query).',
                    },
                    pubmed_id: {
                        type: 'string',
                        description: 'PubMed ID for search_associations (e.g., 25533513).',
                    },
                    rs_id: {
                        type: 'string',
                        description: 'SNP rs ID for get_variant and get_variant_associations (e.g., rs7329174).',
                    },
                    trait: {
                        type: 'string',
                        description: 'Trait/disease term for search_by_trait (e.g., "type 2 diabetes").',
                    },
                    study_id: {
                        type: 'string',
                        description: 'GWAS Catalog study accession for get_study (e.g., GCST000001).',
                    },
                    disease_trait: {
                        type: 'string',
                        description: 'Disease trait name for search_studies (e.g., "Crohn\'s disease").',
                    },
                    gene: {
                        type: 'string',
                        description: 'Gene symbol for get_gene_associations and search_genes (e.g., BRCA1, TP53).',
                    },
                    chromosome: {
                        type: 'string',
                        description: 'Chromosome number for get_region_associations (e.g., "6").',
                    },
                    start: {
                        type: 'integer',
                        description: 'Start position for get_region_associations (e.g., 25000000).',
                    },
                    end: {
                        type: 'integer',
                        description: 'End position for get_region_associations (e.g., 35000000).',
                    },
                    efo_id: {
                        type: 'string',
                        description: 'EFO trait ID for get_trait_associations (e.g., EFO_0001645).',
                    },
                    page: {
                        type: 'integer',
                        description: 'Page number for paginated results (0-indexed, default: 0).',
                    },
                    size: {
                        type: 'integer',
                        description: 'Page size for paginated results (default: 20).',
                    },
                },
                required: ['method'],
            },
        },
    ],
}));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name !== 'gwas_data') {
        return err(`Unknown tool: ${request.params.name}`);
    }
    const args = (request.params.arguments ?? {});
    const method = args.method;
    try {
        switch (method) {
            case 'search_associations':
                return await searchAssociations(args);
            case 'get_variant':
                return await getVariant(args);
            case 'get_variant_associations':
                return await getVariantAssociations(args);
            case 'search_by_trait':
                return await searchByTrait(args);
            case 'get_study':
                return await getStudy(args);
            case 'search_studies':
                return await searchStudies(args);
            case 'get_gene_associations':
                return await getGeneAssociations(args);
            case 'get_region_associations':
                return await getRegionAssociations(args);
            case 'get_trait_associations':
                return await getTraitAssociations(args);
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
