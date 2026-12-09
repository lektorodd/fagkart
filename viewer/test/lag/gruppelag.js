/* Test layers for the groups of the side panel (docs/ARKITEKTUR.md § Felt og krokar): one for each group, one with its own button.
   Uses only fagkart.registerLayer; build with --lag=test/lag/gruppelag.js. */
const sec = (ctx, text) => ctx.h('p', { class: 'note' }, text);
fagkart.registerLayer({ id: 'gr-finn', label: 'Finn-lag', group: 'finn', toolbar: (ctx) => sec(ctx, 'Finn.') });
fagkart.registerLayer({ id: 'gr-innst', label: 'Innstillings-lag', group: 'innstillingar', toolbar: (ctx) => sec(ctx, 'Innstilling.') });
fagkart.registerLayer({ id: 'gr-verktoy', label: 'Verktøy-lag', button: 'Mitt verktøy', toolbar: (ctx) => sec(ctx, 'Verktøy.') });
