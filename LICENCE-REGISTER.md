# Licence register · Ownvero Chat 1.0.0-rc.2

**Scope is private evaluation. Commercial and legal approval are outstanding.** The application runs locally without an Ownvero Chat subscription, central billing service, per-contact charge or required AI service. A perpetual purchase can be supported technically. Rights to sell, redistribute, sublicense and support the product require separate written terms and provenance review. Customers control the self-hosted database and keys. Infrastructure, domains, backups, Docker Desktop eligibility, message volume, carrier registration, payment processing and optional inference can generate independent costs.

## Engineering references

See [pinned sources, authors and inspection notes](docs/RESEARCH.md). Existing engineering and design decisions were retained. No upstream application was vendored for this release.

| Reference | Revision | Credit and use |
| --- | --- | --- |
| mattpocock/skills | dc4eb4d7e5e8c7a6720fb10d7823984ad11b49bf | Matt Pocock, MIT. Regression-first testing. |
| meta/astryx | b6a3c3c5d5433bc555fd358a2d5cd96a7673e7fa | Meta Platforms, Inc., MIT. Theme semantics and contrast. |
| [Unslop](https://heydamir.design/unslop) | 896748a3220f50b16070b065941d9abba9e9b4f3 | Damir Sokolovsky, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Design guidance applied to Ownvero Chat components. No endorsement implied. |
| morluto/rea | 29a6704d0ad84cfa46ea0025d0b563b7fe7b15c6 | morluto, MIT. Bounded parsing and contract checks. |

## Inventory in the AMD64 kit

| Record in audit/ | Observed scope |
| --- | --- |
| source.cdx.json and source-licences.csv | npm CycloneDX, 407 component records from the lockfile. Includes dev and conditional packages. |
| npm-licences.csv and npm-notices.txt | 408 package path entries, including optional targets. 112 paths had no locally collected standalone notice file. Check manifests, sources and platform-specific distributions individually. |
| application.cdx.json and application-licences.csv | Syft, 664 records including files. 301 non-file rows, 11 with NOASSERTION. Includes bundled Next packages and duplicate app entries. |
| postgres.cdx.json and postgres-licences.csv | Syft, 867 records including files. 47 non-file rows, 3 with NOASSERTION. PostgreSQL 17.12 on Alpine. |

The new optional SMTP transport uses Nodemailer 10.6.7 under MIT-0. See the lockfile and inventory for transitive versions. The licence CSV records scanner declarations. Files without an assertion include Node, PostgreSQL and Alpine metadata. Verify those against the exact supplied builds. Keep embedded notices, identify modifications, and assess MIT, ISC, BSD, Apache, MPL, LGPL, GPL and any other applicable obligations for each artefact. Review native binaries, fonts, logos and provider marks separately. Preserve installation and relinking information where applicable. Collect complete matching source, patches and build scripts or provide a compliant source offer where permitted before any redistribution. An SBOM or an application source tarball alone cannot satisfy these obligations. Base-image corresponding source and independent clearance remain open. Do not distribute this kit publicly.
