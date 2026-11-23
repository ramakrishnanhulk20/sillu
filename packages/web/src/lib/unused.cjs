// Stands in for add-ons of the sign-in package that this site never uses: Solana programs and card
// payments. The package names them as optional, and they are not installed in a form that builds.
// next.config.ts points their names here, so nothing of them is bundled. Any code path that would
// call into them is one a learner on X Layer cannot reach.
module.exports = {};
