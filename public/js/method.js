// Method page: the league map hover layer.
import { pageData } from './site.js';
import { mountScatter } from './scatter.js';

const data = pageData() || {};
const fig = document.querySelector('[data-chart="scatter"]');
if (fig && data.points && data.points.length) mountScatter(fig, data.points);
