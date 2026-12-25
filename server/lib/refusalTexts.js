/**
 * What a refused reader is told, in Icelandic (§C307 A2 item 7, [USER] 2026-12-25). The two texts that several guards
 * share; a refusal with a reason of its own keeps its text beside its rule. `error` stays a code or a short English
 * label, because other code compares it; `message` is what a page shows (fetchJson, public/js/htmlUtils.js).
 *
 * __tests__/refusalsInIcelandic.test.js reads every 403 in the server's code and fails on one without such a text.
 */
const { ROLES } = require('../constants');

/** The roles by the names the site uses (layout.js, profile.html). */
const ROLE_NAMES = Object.freeze({
  [ROLES.ADMIN]: 'stjórnandi',
  [ROLES.HEAD_EDITOR]: 'aðalritstjóri',
  [ROLES.EDITOR]: 'yfirlesari',
  [ROLES.VIEWER]: 'áhorfandi',
});

/** @param {string} role the least role that may do it */
const needsRole = (role) => `Þú þarft að vera ${ROLE_NAMES[role] || role} til að gera þetta.`;

/** For a reader who does not head the book. It does not name the book: the slug is the system's word ([USER] 2026-12-25). */
const NEEDS_HEAD_EDITOR_OF_BOOK =
  'Þú þarft að vera aðalritstjóri þessarar bókar til að gera þetta.';

module.exports = { needsRole, NEEDS_HEAD_EDITOR_OF_BOOK };
