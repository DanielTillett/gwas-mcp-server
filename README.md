# GWAS Catalog MCP server

The server uses the [GWAS Catalog v2 API](https://www.ebi.ac.uk/gwas/docs/programmatic-access/rest-api/). The `query` filter searches an EFO trait name. Pagination starts at zero. For regional requests the API pages variants, with a maximum of 20 variants per page and 20 associations per variant. See `variantPage` and `truncatedVariants` for coverage. Request further pages for those IDs with `get_variant_associations`.

## Local checks

Use Node.js 26 or later. Run `npm ci` and `npm test` to build the server and run offline tests over MCP stdio. Run `npm start` to start the server.
