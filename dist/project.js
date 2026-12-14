// The project's published seal signer (also in README.md). It is committed, not read from .env, so a
// fresh clone, the Verify page and scripts/verify.mjs all compare every seal with the same address; a
// seal record served by a site can never name its own signer. Override only with --wallet when you
// check a fork that seals with another key.
export const PROJECT_SIGNER = '2ybWkr53nKbDwUeHcFFtZdyNkr3sdJRHPtLD4g71JRco';
