'use strict';

// One page of a long list. With years of data the full list of delivery notes is tens of megabytes, and while the
// server builds it everybody else waits; so the screens ask for a page (?page=2&limit=50) and the filtering and
// sorting happen in the database. Without ?page a route still answers with the whole array, as before.

const { Op } = require('sequelize');

const wantsPage = (req) => req.query.page !== undefined;

// text typed in a search box, safe to put between % % in a LIKE
const like = (text) => `%${String(text).slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`;

// ?from= / ?to= on the document date (the closed-years view sets "from" for a user who may not see them)
function dateRange(req, where) {
  const { from, to } = req.query;
  if (from || to) where.date = { ...(from ? { [Op.gte]: String(from) } : {}), ...(to ? { [Op.lte]: String(to) } : {}) };
  return where;
}

// Ids are picked first (only one-to-one joins in `idInclude`, so the limit counts documents), then the page's rows
// are loaded with everything on them and put back in the picked order. A page past the end gives the last page.
async function listPage(req, { Model, where, idInclude = [], include = [], order }) {
  const size = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  let page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const pick = () => Model.findAndCountAll({ where, include: idInclude, attributes: ['id'], order, limit: size, offset: (page - 1) * size, distinct: true, subQuery: false });
  let { rows: picked, count } = await pick();
  const pages = Math.max(Math.ceil(count / size), 1);
  if (page > pages) { page = pages; ({ rows: picked, count } = await pick()); }
  const ids = picked.map(r => r.id);
  const found = ids.length ? await Model.findAll({ where: { id: ids }, include }) : [];
  const byId = new Map(found.map(r => [r.id, r]));
  return { rows: ids.map(id => byId.get(id)).filter(Boolean), total: count, page, pages };
}

module.exports = { wantsPage, listPage, dateRange, like };
