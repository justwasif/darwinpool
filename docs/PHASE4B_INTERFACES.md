# Phase 4B interface provenance

This work implements SPEC sections 5–6 without accessing local secrets or sending transactions.
Project contract ABIs are derived from the existing Foundry artifacts. Official
Uniswap v4 and CCA interfaces are sourced from the pinned contracts/lib dependencies.
ENS draft standards and ENSv2 permissions must be checked against authoritative
source definitions before implementation; unavailable definitions must not be
replaced with invented record formats or signature payloads.
