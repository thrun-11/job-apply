// skill/scripts/extract.js
// Browser body script for the job-apply skill.
//
// Evaluated with the claude-chrome `javascript_tool` in the user's real Chrome,
// and with jsdom's `window.eval` in tests (runScripts: 'outside-only').
//
// It defines `collectFields(doc, prefix)` and its final expression returns the
// field list for the current document. No imports, no exports: `javascript_tool`
// returns the completion value of the eval, which is that final expression.
//
// Each field: {id, label, kind, required, options?, name?}
// Controls are tagged with data-jobapply-id. Radio/checkbox options are tagged
// with data-jobapply-group (the field id) and data-jobapply-idx (its position).
// Tags are reused when the script runs again on the same document.

function jaNormalizeText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function jaElementText(el) {
  return el ? jaNormalizeText(el.textContent) : '';
}

function jaComputedStyle(el, doc) {
  const win = doc && doc.defaultView;
  if (!win || !win.getComputedStyle) return null;
  try {
    return win.getComputedStyle(el);
  } catch (err) {
    return null;
  }
}

function jaControlSelector() {
  return [
    'input',
    'select',
    'textarea',
    '[contenteditable=""]',
    '[contenteditable="true"]',
    '[role="combobox"]',
    '[role="listbox"]',
    '[role="textbox"]',
  ].join(', ');
}

/**
 * querySelectorAll across open shadow roots. Boards built as web components
 * (SmartRecruiters Easy Apply is one) keep every control inside shadow DOM,
 * where a document-level query cannot see it. Closed shadow roots stay
 * invisible by design.
 */
function jaDeepQueryAll(root, selector) {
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

function jaIsContentEditable(el) {
  const value = el.getAttribute && el.getAttribute('contenteditable');
  if (value === null || value === undefined) return false;
  return String(value).toLowerCase() !== 'false';
}

function jaKindOf(el) {
  const tag = el.tagName.toLowerCase();
  const role = String((el.getAttribute && el.getAttribute('role')) || '').toLowerCase();

  if (tag === 'select') return 'select';
  if (tag === 'textarea') return 'textarea';

  if (tag === 'input') {
    const type = String((el.getAttribute && el.getAttribute('type')) || 'text').toLowerCase();
    if (type === 'search') return 'text';
    return type;
  }

  if (role === 'combobox' || role === 'listbox') return 'select';
  if (role === 'textbox') return 'text';
  if (jaIsContentEditable(el)) return 'textarea';
  return 'text';
}

function jaById(doc, id) {
  if (!id) return null;
  if (doc.getElementById) {
    const found = doc.getElementById(id);
    if (found) return found;
  }
  return null;
}

function jaLabelledByText(el, doc) {
  const attr = el.getAttribute && el.getAttribute('aria-labelledby');
  if (!attr) return '';
  const parts = String(attr).split(/\s+/).filter(Boolean)
    .map(id => jaElementText(jaById(doc, id)))
    .filter(Boolean);
  return jaNormalizeText(parts.join(' '));
}

function jaLabelText(labelEl) {
  // Text of a label, ignoring the text carried by any embedded form control
  // (e.g. the option text of a <select> wrapped inside a label).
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
  return jaNormalizeText(text);
}

function jaWrappingLabel(el) {
  const label = el.closest ? el.closest('label') : null;
  if (!label) return '';
  return jaLabelText(label) || jaElementText(label);
}

function jaLabelFor(el, doc) {
  const id = el.getAttribute && el.getAttribute('id');
  if (!id) return '';

  if (el.labels && el.labels.length) {
    const direct = jaLabelText(el.labels[0]) || jaElementText(el.labels[0]);
    if (direct) return direct;
  }

  const labels = jaDeepQueryAll(el.getRootNode ? el.getRootNode() : doc, 'label[for]');
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    if (label.htmlFor === id || label.getAttribute('for') === id) {
      const text = jaLabelText(label) || jaElementText(label);
      if (text) return text;
    }
  }
  return '';
}

function jaPrecedingLabelText(el, doc) {
  const matcher = 'label, legend, h1, h2, h3, h4, h5, h6, [role="heading"]';
  const stop = 'input, select, textarea, button, [contenteditable], [role="combobox"], [role="listbox"]';
  let node = el.previousElementSibling;
  let hops = 0;
  while (node && hops < 3) {
    // Do not walk past another form control or a container holding one: its
    // label belongs to that control, not this one.
    if (node.matches && node.matches(stop)) return '';
    if (node.querySelector && node.querySelector(stop)) return '';
    if (node.matches && node.matches(matcher)) {
      const text = jaLabelText(node) || jaElementText(node);
      if (text) return text;
    }
    node = node.previousElementSibling;
    hops += 1;
  }
  return '';
}

function jaContainerLabelText(el, doc, groupMembers) {
  // A label-like child of an ancestor container, e.g.
  // <div class="field"><span class="label">Email</span><input></div>.
  const labelish = [
    '[class*="label"]', '[class*="Label"]',
    '[class*="question"]', '[class*="Question"]',
    '[data-testid*="label"]', '[data-testid*="Label"]',
    'dt', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', '[role="heading"]',
  ].join(', ');
  const controlSelector = 'input, select, textarea, [contenteditable], [role="combobox"], [role="listbox"]';

  let node = el.parentElement;
  let depth = 0;
  while (node && depth < 5) {
    if (node.matches && node.matches('fieldset')) {
      const legend = node.querySelector('legend');
      const text = jaLabelText(legend);
      if (text) return text;
    }

    const ariaLabel = jaNormalizeText(node.getAttribute && node.getAttribute('aria-label'));
    if (ariaLabel) return ariaLabel;

    const labelledBy = jaLabelledByText(node, doc);
    if (labelledBy) return labelledBy;

    const children = Array.from(node.children || []);
    const candidates = children.filter(child =>
      child.matches && child.matches(labelish) && !child.contains(el));

    // A group's container legitimately holds many controls; only controls that
    // are not part of the group itself count against the container heuristic.
    const allControls = node.querySelectorAll
      ? jaDeepQueryAll(node, controlSelector)
      : [];
    const controls = (groupMembers && groupMembers.length)
      ? allControls.filter(control => groupMembers.indexOf(control) === -1)
      : allControls;

    if (candidates.length === 1 && controls.length <= 2) {
      const text = jaLabelText(candidates[0]) || jaElementText(candidates[0]);
      if (text) return text;
    }

    node = node.parentElement;
    depth += 1;
  }
  return '';
}

function jaHumanize(value) {
  const raw = jaNormalizeText(value);
  if (!raw) return '';
  const spaced = raw
    .replace(/[_\-:.]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return '';
  return spaced.replace(/(^|\s)([a-z])/g, (match, lead, ch) => lead + ch.toUpperCase());
}

function jaResolveLabel(el, doc, fallbackName) {
  const labelledBy = jaLabelledByText(el, doc);
  if (labelledBy) return labelledBy;

  const ariaLabel = jaNormalizeText(el.getAttribute && el.getAttribute('aria-label'));
  if (ariaLabel) return ariaLabel;

  const labelFor = jaLabelFor(el, doc);
  if (labelFor) return labelFor;

  const wrapping = jaWrappingLabel(el);
  if (wrapping) return wrapping;

  const preceding = jaPrecedingLabelText(el, doc);
  if (preceding) return preceding;

  const container = jaContainerLabelText(el, doc);
  if (container) return container;

  const placeholder = jaNormalizeText(el.getAttribute && el.getAttribute('placeholder'));
  if (placeholder) return placeholder;

  const ariaPlaceholder = jaNormalizeText(el.getAttribute && el.getAttribute('aria-placeholder'));
  if (ariaPlaceholder) return ariaPlaceholder;

  return jaHumanize(fallbackName || (el.getAttribute && el.getAttribute('id')) || '');
}

function jaCleanLabel(text) {
  let value = jaNormalizeText(text);
  value = value.replace(/\(\s*required\s*\)/ig, ' ');
  value = value.replace(/(^|\s)required\s*$/i, ' ');
  value = value.replace(/\s*[✱*]+\s*$/g, ' ');
  value = value.replace(/^\s*[✱*]+\s*/g, ' ');
  value = value.replace(/\s*[:：]\s*$/g, ' ');
  return jaNormalizeText(value);
}

function jaIsRequired(el, labelText) {
  if (el.required) return true;
  const ariaRequired = el.getAttribute && el.getAttribute('aria-required');
  if (ariaRequired && String(ariaRequired).toLowerCase() === 'true') return true;

  const text = labelText || '';
  if (/[✱*]/.test(text)) return true;
  if (/\(\s*required\s*\)/i.test(text)) return true;
  if (/\brequired\b\s*[:：]?\s*$/i.test(text)) return true;
  return false;
}

function jaIsOffscreen(el, doc) {
  let node = el;
  let depth = 0;
  while (node && node.nodeType === 1 && depth < 6) {
    if (node.hasAttribute && (node.hasAttribute('hidden') ||
        String(node.getAttribute('aria-hidden') || '').toLowerCase() === 'true')) {
      return true;
    }

    const style = jaComputedStyle(node, doc);
    if (style) {
      const display = String(style.display || '').toLowerCase();
      const visibility = String(style.visibility || '').toLowerCase();
      if (display === 'none' || visibility === 'hidden' || visibility === 'collapse') {
        return true;
      }
      const position = String(style.position || '').toLowerCase();
      if (position === 'absolute' || position === 'fixed') {
        const left = parseFloat(style.left);
        const top = parseFloat(style.top);
        if ((Number.isFinite(left) && left <= -500) ||
            (Number.isFinite(top) && top <= -500)) {
          return true;
        }
      }
    }

    node = node.parentElement;
    depth += 1;
  }
  return false;
}

function jaIsHoneypot(el, doc, labelText) {
  const name = String((el.getAttribute && el.getAttribute('name')) || '');
  const id = String((el.getAttribute && el.getAttribute('id')) || '');
  const className = el.className && typeof el.className === 'string' ? el.className : '';
  const haystack = [name, id, className].join(' ');

  if (/(^|[\s_-])hp[_-]/i.test(haystack)) return true;
  if (/honeypot/i.test(haystack)) return true;
  if (/leave[\s_-]*(this[\s_-]*)?blank/i.test(haystack)) return true;

  const text = [labelText, el.getAttribute && el.getAttribute('placeholder')]
    .filter(Boolean).join(' ');
  if (/leave\s+(this\s+)?blank/i.test(text)) return true;
  if (/do\s+not\s+fill/i.test(text)) return true;
  if (/honeypot/i.test(text)) return true;

  return jaIsOffscreen(el, doc);
}

function jaShouldSkip(el, doc) {
  const tag = el.tagName.toLowerCase();

  if (el.hasAttribute && el.hasAttribute('hidden')) return true;
  if (String((el.getAttribute && el.getAttribute('aria-hidden')) || '').toLowerCase() === 'true') {
    return true;
  }

  if (tag === 'input') {
    const type = String((el.getAttribute && el.getAttribute('type')) || 'text').toLowerCase();
    if (type === 'hidden' || type === 'submit' || type === 'button' ||
        type === 'reset' || type === 'image') {
      return true;
    }
  }

  if (el.disabled) return true;
  if (String((el.getAttribute && el.getAttribute('aria-disabled')) || '').toLowerCase() === 'true') {
    return true;
  }

  if (el.readOnly) {
    const type = String((el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
    if (type !== 'file') return true;
  }

  return jaIsOffscreen(el, doc);
}

function jaOptionLabel(el, doc) {
  const wrapping = el.closest ? el.closest('label') : null;
  if (wrapping) {
    const text = jaLabelText(wrapping);
    if (text) return text;
  }

  const labelFor = jaLabelFor(el, doc);
  if (labelFor) return labelFor;

  const ariaLabel = jaNormalizeText(el.getAttribute && el.getAttribute('aria-label'));
  if (ariaLabel) return ariaLabel;

  // Options often look like <input type="checkbox" value="py"><label>Python</label>.
  let sibling = el.nextElementSibling;
  let hops = 0;
  while (sibling && hops < 2) {
    if (sibling.matches && sibling.matches('input, select, textarea')) break;
    if (sibling.matches && sibling.matches('label')) {
      const text = jaLabelText(sibling) || jaElementText(sibling);
      if (text) return text;
    }
    sibling = sibling.nextElementSibling;
    hops += 1;
  }

  const value = jaNormalizeText(el.getAttribute && el.getAttribute('value'));
  return value;
}

function jaResolveGroupLabel(members, doc, fallbackName) {
  const first = members[0];

  // A group of one (typically a lone checkbox) is just a control: resolve it
  // through the standard order so its own wrapping label / label[for] wins
  // over a preceding heading.
  if (members.length === 1) {
    return jaResolveLabel(first, doc, fallbackName);
  }

  for (let i = 0; i < members.length; i++) {
    const labelledBy = jaLabelledByText(members[i], doc);
    if (labelledBy) return labelledBy;
    const ariaLabel = jaNormalizeText(members[i].getAttribute && members[i].getAttribute('aria-label'));
    if (ariaLabel) return ariaLabel;
  }

  let node = first.parentElement;
  let depth = 0;
  while (node && depth < 6) {
    const labelledBy = jaLabelledByText(node, doc);
    if (labelledBy) return labelledBy;

    const ariaLabel = jaNormalizeText(node.getAttribute && node.getAttribute('aria-label'));
    if (ariaLabel) return ariaLabel;

    if (node.matches && node.matches('fieldset')) {
      const legend = node.querySelector('legend');
      const text = jaLabelText(legend);
      if (text) return text;
    }

    const preceding = jaPrecedingLabelText(node, doc);
    if (preceding) return preceding;

    node = node.parentElement;
    depth += 1;
  }

  const preceding = jaPrecedingLabelText(first, doc);
  if (preceding) return preceding;

  // The question may live in a label-like span in the group's field container.
  const container = jaContainerLabelText(first, doc, members);
  if (container) return container;

  return jaHumanize(fallbackName);
}

function jaSelectOptions(el) {
  const options = el.options ? Array.from(el.options) : [];
  const texts = options
    .map(option => jaNormalizeText(option.textContent))
    .filter(Boolean);
  return texts;
}

function jaOptionListFor(el, label) {
  if (el.tagName.toLowerCase() === 'select') {
    const options = jaSelectOptions(el);
    return options.length ? options : undefined;
  }

  const type = String((el.getAttribute && el.getAttribute('type')) || '').toLowerCase();
  if (type === 'radio' || type === 'checkbox') {
    const option = jaNormalizeText(el.getAttribute && el.getAttribute('value')) || label;
    return option ? [option] : undefined;
  }
  return undefined;
}

function jaNextIdFactory(prefix, existing) {
  let sequence = 0;
  return function nextId() {
    let candidate;
    do {
      sequence += 1;
      candidate = prefix + sequence;
    } while (existing.has(candidate));
    existing.add(candidate);
    return candidate;
  };
}

function jaGroupKeyOf(el, formKeys) {
  const tag = el.tagName.toLowerCase();
  if (tag !== 'input') return null;

  const type = String((el.getAttribute && el.getAttribute('type')) || 'text').toLowerCase();
  if (type !== 'radio' && type !== 'checkbox') return null;

  const name = el.getAttribute && el.getAttribute('name');
  if (!name) return null;

  const form = el.form || null;
  let formKey = 'doc';
  if (form) {
    if (!formKeys.has(form)) formKeys.set(form, 'form' + formKeys.size);
    formKey = formKeys.get(form);
  }
  return formKey + '|' + type + '|' + name;
}

function collectFields(doc, prefix) {
  const documentRef = doc || (typeof document !== 'undefined' ? document : null);
  if (!documentRef) return [];

  const idPrefix = prefix == null ? 'ja' : String(prefix);
  const root = documentRef.body || documentRef.documentElement || documentRef;
  const raw = jaDeepQueryAll(root, jaControlSelector());

  const existing = new Set();
  const tagged = jaDeepQueryAll(root, '[data-jobapply-id], [data-jobapply-group]');
  for (let i = 0; i < tagged.length; i++) {
    const fieldId = tagged[i].getAttribute('data-jobapply-id');
    const groupId = tagged[i].getAttribute('data-jobapply-group');
    if (fieldId) existing.add(fieldId);
    if (groupId) existing.add(groupId);
  }
  const nextId = jaNextIdFactory(idPrefix, existing);

  const formKeys = new Map();
  const groups = new Map();
  for (let i = 0; i < raw.length; i++) {
    const key = jaGroupKeyOf(raw[i], formKeys);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(raw[i]);
  }

  const fields = [];
  const processed = new Set();

  for (let i = 0; i < raw.length; i++) {
    const el = raw[i];
    if (processed.has(el)) continue;

    const tag = el.tagName.toLowerCase();
    const groupKey = jaGroupKeyOf(el, formKeys);

    if (groupKey && groups.has(groupKey)) {
      const all = groups.get(groupKey);
      all.forEach(member => processed.add(member));

      const members = all.filter(member => !jaShouldSkip(member, documentRef));
      const usable = members.filter(member =>
        !jaIsHoneypot(member, documentRef, jaOptionLabel(member, documentRef)));
      if (!usable.length) continue;

      const name = usable[0].getAttribute('name') || '';
      const kind = String((usable[0].getAttribute('type') || 'radio')).toLowerCase();
      const rawLabel = jaResolveGroupLabel(usable, documentRef, name);
      const label = jaCleanLabel(rawLabel);
      if (!label) continue;

      const required = usable.some(member => jaIsRequired(member, '')) ||
        jaIsRequired(usable[0], rawLabel);

      let id = '';
      for (let j = 0; j < usable.length; j++) {
        const groupId = usable[j].getAttribute('data-jobapply-group');
        if (groupId) { id = groupId; break; }
      }
      if (!id) {
        for (let j = 0; j < usable.length; j++) {
          const fieldId = usable[j].getAttribute('data-jobapply-id');
          if (fieldId) { id = fieldId; break; }
        }
      }
      if (!id) id = nextId();

      const options = [];
      for (let j = 0; j < usable.length; j++) {
        const optionLabel = jaOptionLabel(usable[j], documentRef) || usable[j].getAttribute('value');
        if (optionLabel) options.push(optionLabel);
      }

      for (let j = 0; j < usable.length; j++) {
        usable[j].setAttribute('data-jobapply-group', id);
        const existingIdx = usable[j].getAttribute('data-jobapply-idx');
        if (existingIdx === null || existingIdx === '') {
          usable[j].setAttribute('data-jobapply-idx', String(j));
        }
        if (usable[j].hasAttribute && usable[j].hasAttribute('data-jobapply-id')) {
          usable[j].removeAttribute('data-jobapply-id');
        }
      }

      const field = { id, label, kind, required };
      if (options.length) field.options = options;
      if (name) field.name = name;
      fields.push(field);
      continue;
    }

    processed.add(el);
    if (jaShouldSkip(el, documentRef)) continue;

    const name = el.getAttribute('name') || '';
    const rawLabel = jaResolveLabel(el, documentRef, name || el.getAttribute('id') || '');
    if (jaIsHoneypot(el, documentRef, rawLabel)) continue;

    const label = jaCleanLabel(rawLabel);
    if (!label) continue;

    const required = jaIsRequired(el, rawLabel);

    let id = el.getAttribute('data-jobapply-id');
    if (!id) {
      id = nextId();
      el.setAttribute('data-jobapply-id', id);
    }

    const field = { id, label, kind: jaKindOf(el), required };
    const options = jaOptionListFor(el, label);
    if (options) field.options = options;
    if (name) field.name = name;
    fields.push(field);
  }

  return fields;
}

collectFields(document, 'ja');
