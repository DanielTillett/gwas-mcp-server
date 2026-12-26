# GWAS Catalog MCP server

Find studies and reported associations by trait, study, gene or variant.

Use the trait ID that the search returns. The catalogue can return identifiers from different ontologies.

## Connect a client

Use Node.js 26 or later. Run these commands in the repository directory.

```sh
npm ci
npm test
```

Replace `/absolute/path/to` with the directory that contains your checkout. Add this entry to your client’s Model Context Protocol (MCP) configuration. The client starts the server over standard input and output.

```json
{
  "mcpServers": {
    "gwas": {
      "command": "node",
      "args": [
        "/absolute/path/to/gwas-mcp-server/build/index.js"
      ]
    }
  }
}
```

## Try a request

Select `gwas_data` in your MCP client. Pass this JSON as the tool arguments.

```json
{
  "method": "search_associations",
  "query": "type 2 diabetes mellitus",
  "size": 1
}
```

## Use with BioClaw

Set `GWAS_MCP_SERVER_PATH` in BioClaw’s `.env` to the absolute path of this checkout. Run `npm run test:genomics` from BioClaw to check the [whole suite](https://github.com/DanielTillett/bioclaw/blob/main/docs/servers.md). Prepare the other servers in the suite first.

## Operation reference

The server exposes 1 tool and 10 operations.

### `gwas_data`

Pass one of these values in `method`. Use `tools/list` to check the input schema. Each row shows the other fields in one example request. A dash means the example used only `method`.

| Method | Example fields |
| --- | --- |
| `search_associations` | `query`, `size` |
| `get_variant` | `rs_id` |
| `get_variant_associations` | `rs_id`, `size` |
| `search_by_trait` | `trait`, `size` |
| `get_study` | `study_id` |
| `search_studies` | `size`, `disease_trait` |
| `get_gene_associations` | `gene`, `size` |
| `get_region_associations` | `chromosome`, `start`, `end`, `size` |
| `get_trait_associations` | `efo_id`, `size` |
| `search_genes` | `size`, `gene` |

## Reading the results

The server uses the [GWAS Catalog v2 API](https://www.ebi.ac.uk/gwas/docs/programmatic-access/rest-api/). The `query` filter searches an EFO trait name. Pagination starts at zero. For regional requests the API pages variants, with a maximum of 20 variants per page and 20 associations per variant. See `variantPage` and `truncatedVariants` for coverage. Request further pages for those IDs with `get_variant_associations`.
