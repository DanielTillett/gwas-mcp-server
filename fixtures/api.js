import axios from 'axios';

axios.defaults.adapter = async config => {
  if (config.params?.efo_trait === 'incomplete') return { config, data: { _embedded: { associations: [] }, page: { number: 0, totalPages: 2, totalElements: 22 } } };
  const { url, params } = config;
  if (!config.baseURL.endsWith('/v2')) throw new Error('Expected v2');
  if (params?.page === 5) return { data: { page: { totalElements: 21, totalPages: 2, number: 5 } } };
  if (params?.efo_trait === 'broken') return { data: {} };
  if (url === '/studies/example') return { data: { accession_id: 'example', disease_trait: 'Demo' } };
  if (url === '/single-nucleotide-polymorphisms' && params.bp_start === 1 && params.bp_end === 10) {
    return { data: { _embedded: { snps: [{ rs_id: 'rs1' }] }, page: { totalElements: 1, totalPages: 1, number: 0 } } };
  }
  if (url !== '/associations' || !(params.efo_trait === 'example' || params.rs_id === 'rs1')) {
    throw new Error('Missing filter');
  }
  return { data: { _embedded: { associations: [
    { association_id: 42, pvalue_mantissa: 2, pvalue_exponent: -7, accession_id: 'study' },
  ] }, page: { totalElements: 21, totalPages: 2, number: params.page } } };
};
