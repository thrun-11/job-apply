// skill/scripts/fill.js
// Browser body script for the job-apply skill.
//
// Evaluated with the claude-chrome `javascript_tool` in the user's real Chrome,
// and with jsdom's `window.eval` in tests (runScripts: 'outside-only').
//
// It defines `fillAll(answers)` and its final expression fills the current
// document from `globalThis.__jobapplyAnswers`. No imports, no exports:
// `javascript_tool` returns the completion value of the eval.
//
// `answers` is Record<id, string|string[]|null>. The result is
// {id, ok, error?}[]; it never throws. Text-like controls are set through the
// native prototype setter and then fire `input`, `change` and `blur`. Selects
// match an option by text or value. Radio/checkbox groups are tagged with
// data-jobapply-group (field id) and data-jobapply-idx (position); a lone
// radio/checkbox carries data-jobapply-id instead. File inputs are skipped:
// the skill uploads them with `file_upload`.
//
// Only function declarations live at the top level, so the script can be
// evaluated again on the same page without redeclaration errors (see
// extract.js for the same convention).

function jaFillNormalize(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** querySelectorAll across open shadow roots, matching extract.js. */
function jaFillDeepQueryAll(root, selector) {
  const found = [];
  const visit = (node) => {
    if (!node || typeof node.querySelectorAll !== 'function') return;
    const matches = node.querySelectorAll(selector);
    for (let i = 0; i < matches.length; i++) found.push(matches[i]);
    const all = node.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      if (all[i].shadowRoot) visit(all[i].shadowRoot);
    }
  };
  visit(root);
  return found;
}

function jaFillView(el) {
  const doc = el && el.ownerDocument;
  const view = doc && doc.defaultView;
  if (view) return view;
  return typeof globalThis !== 'undefined' ? globalThis : null;
}

function jaFillEmit(el, type) {
  const view = jaFillView(el);
  const bubbles = type !== 'blur';
  let event = null;
  try {
    if (view && typeof view.Event === 'function') {
      event = new view.Event(type, { bubbles: bubbles, cancelable: true });
    }
  } catch (err) {
    event = null;
  }
  if (!event) {
    const doc = el.ownerDocument;
    if (!doc || !doc.createEvent) return;
    event = doc.createEvent('Event');
    event.initEvent(type, bubbles, true);
  }
  try {
    el.dispatchEvent(event);
  } catch (err) {
    // A detached node or a hostile page: filling the rest still matters.
  }
}

function jaFillEmitFieldEvents(el) {
  jaFillEmit(el, 'input');
  jaFillEmit(el, 'change');
  jaFillEmit(el, 'blur');
}

function jaFillSetNativeValue(el, value) {
  const tag = el.tagName ? el.tagName.toLowerCase() : '';
  const view = jaFillView(el);
  const proto = tag === 'textarea'
    ? (view && view.HTMLTextAreaElement && view.HTMLTextAreaElement.prototype)
    : (view && view.HTMLInputElement && view.HTMLInputElement.prototype);

  let applied = false;
  if (proto) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
      applied = true;
    }
  }
  if (!applied) el.value = value;
}

function jaFillTextOf(el) {
  return jaFillNormalize(el && el.textContent);
}

function jaFillLabelText(labelEl) {
  // Text of a label, ignoring the text carried by an embedded form control.
  if (!labelEl) return '';
  let text = '';
  const nodes = labelEl.childNodes || [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.nodeType === 3) {
      text += ' ' + node.nodeValue;
    } else if (node.nodeType === 1) {
      const tag = node.tagName.toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea' ||
          tag === 'button' || tag === 'script' || tag === 'style') {
        continue;
      }
      text += ' ' + node.textContent;
    }
  }
  return jaFillNormalize(text);
}

function jaFillLabelFor(el) {
  const id = el.getAttribute && el.getAttribute('id');
  if (!id) return '';
  if (el.labels && el.labels.length) {
    const text = jaFillLabelText(el.labels[0]) || jaFillTextOf(el.labels[0]);
    if (text) return text;
  }
  const doc = el.ownerDocument;
  if (!doc || !doc.querySelectorAll) return '';
  const labels = jaFillDeepQueryAll(el.getRootNode ? el.getRootNode() : doc, 'label[for]');
  for (let i = 0; i < labels.length; i++) {
    if (labels[i].getAttribute('for') === id) {
      const text = jaFillLabelText(labels[i]) || jaFillTextOf(labels[i]);
      if (text) return text;
    }
  }
  return '';
}

function jaFillOptionLabel(el) {
  const wrapping = el.closest ? el.closest('label') : null;
  if (wrapping) {
    const text = jaFillLabelText(wrapping);
    if (text) return text;
  }

  const labelFor = jaFillLabelFor(el);
  if (labelFor) return labelFor;

  const ariaLabel = el.getAttribute && el.getAttribute('aria-label');
  if (ariaLabel) {
    const text = jaFillNormalize(ariaLabel);
    if (text) return text;
  }

  // Options often look like <input type="checkbox" value="py"><label>Python</label>.
  let sibling = el.nextElementSibling;
  let hops = 0;
  while (sibling && hops < 2) {
    if (sibling.matches && sibling.matches('input, select, textarea')) break;
    if (sibling.matches && sibling.matches('label')) {
      const text = jaFillLabelText(sibling) || jaFillTextOf(sibling);
      if (text) return text;
    }
    sibling = sibling.nextElementSibling;
    hops += 1;
  }

  return jaFillNormalize(el.getAttribute && el.getAttribute('value'));
}

function jaFillYesNoKind(value) {
  const text = jaFillNormalize(value);
  if (/^(?:yes|y|true|on|1)(?:\b|$)/.test(text)) return 'yes';
  if (/^(?:no|n|false|off|0)(?:\b|$)/.test(text)) return 'no';
  return null;
}

function jaFillMatchesExact(el, wanted) {
  // Compare the answer with the control's own value and option label only.
  const want = jaFillNormalize(wanted);
  if (!want) return false;
  const value = jaFillNormalize(el.getAttribute && el.getAttribute('value'));
  const label = jaFillOptionLabel(el);
  if (value && value === want) return true;
  if (label && label === want) return true;
  return false;
}

function jaFillMatchesSynonym(el, wanted) {
  // Yes/no synonyms only ("Yes" matches value "y"). Exact value/label matches
  // are handled separately so they always win.
  const wantKind = jaFillYesNoKind(wanted);
  if (!wantKind) return false;
  return jaFillYesNoKind(el.getAttribute && el.getAttribute('value')) === wantKind ||
    jaFillYesNoKind(jaFillOptionLabel(el)) === wantKind;
}

function jaFillSetChecked(el, desired) {
  const target = Boolean(desired);
  if (Boolean(el.checked) === target) return;

  const type = String((el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
  if (type === 'radio' && !target) {
    // Clicking a radio always checks it; clear it directly instead.
    el.checked = false;
    jaFillEmit(el, 'input');
    jaFillEmit(el, 'change');
    return;
  }

  if (typeof el.click === 'function') {
    try {
      el.click();
    } catch (err) {
      // Fall through to the direct assignment below.
    }
    if (Boolean(el.checked) === target) return;
  }

  el.checked = target;
  jaFillEmit(el, 'input');
  jaFillEmit(el, 'change');
}

function jaFillNodesWithAttribute(doc, attr) {
  if (!doc || !doc.querySelectorAll) return [];
  return jaFillDeepQueryAll(doc, '[' + attr + ']');
}

function jaFillFindById(doc, id) {
  const wanted = String(id);
  const nodes = jaFillNodesWithAttribute(doc, 'data-jobapply-id');
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].getAttribute('data-jobapply-id') === wanted) return nodes[i];
  }
  return null;
}

function jaFillFindGroup(doc, id) {
  const wanted = String(id);
  const members = jaFillNodesWithAttribute(doc, 'data-jobapply-group')
    .filter(el => el.getAttribute('data-jobapply-group') === wanted);

  // data-jobapply-idx is the option position recorded by extract.js.
  members.sort((a, b) => {
    const ai = Number(a.getAttribute('data-jobapply-idx'));
    const bi = Number(b.getAttribute('data-jobapply-idx'));
    const aOk = Number.isFinite(ai);
    const bOk = Number.isFinite(bi);
    if (aOk && bOk && ai !== bi) return ai - bi;
    if (aOk && !bOk) return -1;
    if (!aOk && bOk) return 1;
    return 0;
  });
  return members;
}

function jaFillFindMember(members, wanted) {
  const want = jaFillNormalize(wanted);
  if (!want) return null;

  // 1. Exact value/label always wins, so options literally valued "0"/"1"
  // are never hijacked by the yes/no synonyms below.
  for (let i = 0; i < members.length; i++) {
    if (jaFillMatchesExact(members[i], want)) return members[i];
  }

  // 2. A caller may address an option by its recorded position. This runs
  // before the yes/no pass because jaFillYesNoKind reads "0"/"1" as No/Yes;
  // otherwise index addresses would select the opposite option.
  if (/^\d+$/.test(want)) {
    const index = Number(want);
    for (let i = 0; i < members.length; i++) {
      const idx = Number(members[i].getAttribute('data-jobapply-idx'));
      if (Number.isFinite(idx) && idx === index) return members[i];
    }
  }

  // 3. Yes/no synonyms ("Yes" matches value "y").
  for (let i = 0; i < members.length; i++) {
    if (jaFillMatchesSynonym(members[i], want)) return members[i];
  }
  return null;
}

function jaFillFindOption(select, wanted) {
  const options = select.options
    ? Array.prototype.slice.call(select.options)
    : Array.prototype.slice.call(select.querySelectorAll('option'));
  const want = jaFillNormalize(wanted);
  if (!want) return null;

  for (let i = 0; i < options.length; i++) {
    if (jaFillNormalize(options[i].textContent) === want) return options[i];
  }
  for (let i = 0; i < options.length; i++) {
    if (jaFillNormalize(options[i].getAttribute('value')) === want) return options[i];
  }
  return null;
}

function jaFillSelect(el, id, value) {
  const values = Array.isArray(value) ? value : [value];
  const options = el.options
    ? Array.prototype.slice.call(el.options)
    : Array.prototype.slice.call(el.querySelectorAll('option'));

  if (el.multiple) {
    const chosen = [];
    for (let i = 0; i < values.length; i++) {
      const option = jaFillFindOption(el, values[i]);
      if (!option) {
        return { id: id, ok: false, error: 'No option matching "' + values[i] + '"' };
      }
      chosen.push(option);
    }
    for (let i = 0; i < options.length; i++) options[i].selected = false;
    for (let i = 0; i < chosen.length; i++) chosen[i].selected = true;
  } else {
    const wanted = values.length ? values[0] : null;
    const option = jaFillFindOption(el, wanted);
    if (!option) {
      return { id: id, ok: false, error: 'No option matching "' + wanted + '"' };
    }
    el.selectedIndex = option.index;
  }

  jaFillEmitFieldEvents(el);
  return { id: id, ok: true };
}

function jaFillText(el, id, value) {
  let text;
  if (Array.isArray(value)) text = value.join(', ');
  else text = String(value == null ? '' : value);

  const tag = el.tagName ? el.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea') {
    jaFillSetNativeValue(el, text);
  } else {
    // contenteditable / role=textbox surfaces.
    el.textContent = text;
  }

  jaFillEmitFieldEvents(el);
  return { id: id, ok: true };
}

function jaFillStandaloneChoice(el, id, value) {
  const entries = Array.isArray(value) ? value : [value];
  let matched = false;
  let desired = false;

  for (let i = 0; i < entries.length && !matched; i++) {
    const entry = entries[i];
    if (jaFillMatchesExact(el, entry)) {
      matched = true;
      desired = true;
      break;
    }
    const kind = jaFillYesNoKind(entry);
    if (kind === 'yes') {
      matched = true;
      desired = true;
    } else if (kind === 'no') {
      matched = true;
      desired = false;
    }
  }

  if (!matched) {
    return {
      id: id,
      ok: false,
      error: 'Answer "' + value + '" does not match this control',
    };
  }

  jaFillSetChecked(el, desired);
  return { id: id, ok: true };
}

function jaFillGroup(doc, id, value) {
  const members = jaFillFindGroup(doc, id);
  if (!members.length) {
    return { id: id, ok: false, error: 'No radio/checkbox group for ' + id };
  }

  const type = String((members[0].getAttribute('type') || 'radio')).toLowerCase();
  if (type === 'radio') {
    const wanted = Array.isArray(value) ? value[0] : value;
    const member = jaFillFindMember(members, wanted);
    if (!member) {
      return { id: id, ok: false, error: 'No option matching "' + wanted + '"' };
    }
    jaFillSetChecked(member, true);
    return { id: id, ok: true };
  }

  // Checkbox groups take a single answer or an array of option texts.
  const entries = Array.isArray(value) ? value : [value];
  const selected = [];
  const unmatched = [];
  for (let i = 0; i < entries.length; i++) {
    const member = jaFillFindMember(members, entries[i]);
    if (!member) {
      unmatched.push(entries[i]);
    } else if (selected.indexOf(member) === -1) {
      selected.push(member);
    }
  }
  if (unmatched.length) {
    return { id: id, ok: false, error: 'No option matching "' + unmatched.join('", "') + '"' };
  }

  for (let i = 0; i < members.length; i++) {
    jaFillSetChecked(members[i], selected.indexOf(members[i]) !== -1);
  }
  return { id: id, ok: true };
}

function jaFillControl(el, id, value) {
  const tag = el.tagName ? el.tagName.toLowerCase() : '';

  if (tag === 'select') return jaFillSelect(el, id, value);
  if (tag === 'textarea') return jaFillText(el, id, value);

  if (tag === 'input') {
    const type = String((el.getAttribute && el.getAttribute('type')) || 'text').toLowerCase();
    if (type === 'radio' || type === 'checkbox') {
      return jaFillStandaloneChoice(el, id, value);
    }
    if (type === 'file') {
      // Uploaded by the skill through `file_upload`, never by a value setter.
      return { id: id, ok: true };
    }
    return jaFillText(el, id, value);
  }

  const editable = el.getAttribute && el.getAttribute('contenteditable');
  if (editable !== null && editable !== undefined && String(editable).toLowerCase() !== 'false') {
    return jaFillText(el, id, value);
  }

  return { id: id, ok: false, error: 'Unsupported control for ' + id };
}

function jaFillOne(doc, id, value) {
  const el = jaFillFindById(doc, id);
  if (el) return jaFillControl(el, id, value);

  const members = jaFillFindGroup(doc, id);
  if (members.length) return jaFillGroup(doc, id, value);

  return { id: id, ok: false, error: 'Control not found for ' + id };
}

function fillAll(answers) {
  const results = [];
  try {
    const doc = (typeof globalThis !== 'undefined' && globalThis.document) ||
      (typeof document !== 'undefined' ? document : null);
    if (!doc || !answers || typeof answers !== 'object') return results;

    const ids = Object.keys(answers);
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      let value;
      try {
        value = answers[id];
      } catch (err) {
        results.push({ id: id, ok: false, error: 'Could not read the answer' });
        continue;
      }

      // A null answer means "leave this control alone".
      if (value === null || value === undefined) continue;

      try {
        results.push(jaFillOne(doc, id, value));
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        results.push({ id: id, ok: false, error: message });
      }
    }
  } catch (err) {
    // fillAll never throws.
  }
  return results;
}

fillAll(globalThis.__jobapplyAnswers);
