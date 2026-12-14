// The fade chart model (shared by the site builder and the browser): the median holders and price
// of one cohort, week by week after the holder peak, with the middle half as a band.
// curve: one entry of fadeData().curves (src/fade.mjs).
export function fadeModel(curve) {
  const col = (arr, k) => arr.map(s => (s && s[k] != null ? s[k] : null));
  return {
    kind: 'week', x: curve.weeks.slice(), n: curve.holders.map(s => s.n),
    axisTitle: 'Percent of the holder peak week (= 100)',
    axisTitleShort: 'Percent of the peak week',
    title: `The fade: median holders and price of ${curve.n} tokens over the ${curve.horizon} weeks after their holder peak`,
    series: [
      { key: 'holders', cls: 'holders', name: 'Holders, median', short: 'Holders', v: col(curve.holders, 'med'), band: { lo: col(curve.holders, 'lo'), hi: col(curve.holders, 'hi') } },
      { key: 'price', cls: 'price', name: 'Price, median', short: 'Price', v: col(curve.price, 'med'), band: { lo: col(curve.price, 'lo'), hi: col(curve.price, 'hi') } },
    ],
  };
}
