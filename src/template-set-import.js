// Import of a template set: how the entries of a set relate to the own templates of the driver (match), what the
// driver's choices in the preview lead to (check), and the new list of own templates (apply). Pure data in and out:
// the entries come from root.FlexTemplateSet.read, the name rules from root.FlexOwnTemplates and the comparison of
// two template texts from root.FlexTemplateChoice, both read at call time.
(root => {
  'use strict';

  // The name with " (number)" after it. A name too long for that is cut to whole characters (grapheme clusters, as
  // FlexOwnTemplates.checkName counts them), so the number always stays and the result has at most maxLength of them.
  function numbered(name, number, maxLength) {
    const suffix = ` (${number})`;
    const characters = Array.from(new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(name), ({segment}) => segment);
    return characters.slice(0, maxLength - suffix.length).join('').trimEnd() + suffix;
  }

  // The preview rows of the entries of a set, one per entry in order: {entry, state, mine?, copyName?}. state is
  // 'damaged'; 'there' when the own template mine has the entry's name (sameName) and text, whatever the ids; 'match'
  // when mine has the entry's id or, without one, its name; or 'new'. A 'match' row has the copyName suggested for
  // Keep both: free among the own templates, the entries and the copy names of the rows before.
  function match(entries, list, {maxLength}) {
    const {sameName} = root.FlexOwnTemplates;
    // The names a copy cannot take: those of the own templates and the entries, then each copy name given.
    const taken = [...list, ...entries.filter(({name}) => name)].map(({name}) => name);
    const isTaken = free => taken.some(name => sameName(name, free));
    // The names that needed a number, as {samples, number}: every number below number is taken for them. samples is the
    // name with one number of every length, as names alike with a number can differ without one (they are cut to fit).
    const tried = [];
    // The first free name with a number for a copy of a template with the name. It goes on from the number the last
    // copy of such a name got, so that many equal names stay fast.
    const freeNumbered = name => {
      const samples = [2, 10, 100, 1000].map(number => numbered(name, number, maxLength));
      let last = tried.find(other => other.samples.every((sample, index) => sameName(sample, samples[index])));
      if (!last) tried.push(last = {samples, number: 2});
      while (isTaken(numbered(name, last.number, maxLength))) last.number++;
      return numbered(name, last.number, maxLength);
    };
    // A free name for the copy of the entry that Keep both adds: its own, or else one with a number.
    const copyName = entry => {
      // The entry's own name is in taken once; only another one with it counts.
      const alone = taken.filter(name => sameName(name, entry.name)).length === 1;
      const free = alone ? entry.name : freeNumbered(entry.name);
      taken.push(free);
      return free;
    };
    return entries.map(entry => {
      if (entry.damaged) return {entry, state: 'damaged'};
      const named = list.find(template => sameName(template.name, entry.name));
      if (named && root.FlexTemplateChoice.same(named, entry)) return {entry, state: 'there', mine: named};
      const mine = list.find(template => template.id === entry.id) ?? named;
      return mine ? {entry, state: 'match', mine, copyName: copyName(entry)} : {entry, state: 'new'};
    });
  }

  // Whether the driver asks to import the row: a ticked new entry, or a ticked match with Keep both or Replace.
  function isWanted({state}, {ticked, action}) {
    return ticked && (state === 'new' || (state === 'match' && (action === 'both' || action === 'replace')));
  }

  // The name the row shows, here and in the preview (FlexTemplateSetImportRows): what the driver typed, as typed, or
  // else the copy name for Keep both and the name of the entry otherwise; undefined for a damaged entry without a name.
  function shownName({entry, state, copyName}, {action, name}) {
    return name ?? (state === 'match' && action === 'both' ? copyName : entry.name);
  }

  // The own template a row replaces once it is imported, or undefined when it adds one.
  function replacedBy({state, mine}, {action}) {
    return state === 'match' && action === 'replace' ? mine : undefined;
  }

  // One pass over the names: the problem of every row, or undefined, where problems holds those the pass before found.
  // An own template that a wanted row without a problem replaces no longer holds its name; every other one does. Of
  // two rows with one name the first valid one holds it.
  function findProblems(rows, choices, list, maxLength, problems) {
    const wanted = rows.map((row, index) => isWanted(row, choices[index]) && !problems[index]);
    const replaced = new Set(rows.map((row, index) => wanted[index] ? replacedBy(row, choices[index]) : undefined));
    // The templates whose names are held: the own ones that stay and the valid rows so far.
    const held = list.filter(template => !replaced.has(template));
    // The own templates the valid rows so far replace.
    const targets = new Set();
    return rows.map((row, index) => {
      if (!wanted[index]) return problems[index];
      const {name, problem, clash} = root.FlexOwnTemplates.checkName(shownName(row, choices[index]), held, {maxLength});
      if (problem) return problem;
      const target = replacedBy(row, choices[index]);
      if (target && targets.has(target)) return 'replacedTwice';
      if (clash) return 'taken';
      held.push({...row.entry, name});
      targets.add(target);
      return undefined;
    });
  }

  // What the driver's choices lead to, per row: {name, problem?, imported, target?}. choices holds one {ticked, action,
  // name?} per row and stays as it is; name is the name to show (shownName). problem is 'empty', 'tooLong',
  // 'replacedTwice' (an earlier row replaces the same own template) or 'taken', and only a wanted row (isWanted) has
  // one; it is not imported until the driver solves it. Names are those after the import, so rows may swap the names of
  // the own templates they replace. target is the own template an imported row replaces.
  function check(rows, choices, list, {maxLength}) {
    // A row with a problem leaves the own template it would replace under its name, which another row may want: passes
    // follow until one finds nothing new. A found problem stays, so there are at most as many passes as rows, plus one.
    let problems, found = [];
    do {
      problems = found;
      found = findProblems(rows, choices, list, maxLength, problems);
    } while (found.some((problem, index) => problem !== problems[index]));
    return rows.map((row, index) => {
      const name = shownName(row, choices[index]), problem = problems[index];
      if (problem) return {name, problem, imported: false};
      if (!isWanted(row, choices[index])) return {name, imported: false};
      const target = replacedBy(row, choices[index]);
      return target ? {name, imported: true, target} : {name, imported: true};
    });
  }

  // The id every row's template has after the import, per row: the entry's own for a new one, a new id for a copy, the
  // own template's for a replaced one and one already there; undefined for a row that is not imported.
  function resultingIds(rows, checked, newId) {
    const used = new Set();
    return rows.map(({entry, state, mine}, index) => {
      const {imported, target} = checked[index];
      if (state === 'there') return mine.id;
      if (!imported) return undefined;
      if (target) return target.id;
      // A set may repeat an id; the first new entry keeps it.
      const id = state === 'new' && !used.has(entry.id) ? entry.id : newId();
      used.add(id);
      return id;
    });
  }

  // The import itself, as check says it: {list, added, replaced, skipped}. list is the new list of own templates: the
  // replaced ones keep their id and place and take the name, text and base of their entry, the added ones follow in row
  // order, and all others stay the same objects, also those based on a replaced one. added and replaced hold the
  // stored templates in row order; skipped counts all other rows. builtins are the built-in templates by issue type
  // key and newId makes the id of a copy (FlexOwnTemplates.newId). No input is changed.
  function apply(rows, choices, list, {maxLength, builtins, newId}) {
    const checked = check(rows, choices, list, {maxLength});
    const ids = resultingIds(rows, checked, newId);
    // The id of the template a base on an own template leads to, by the id it names: the template the entry with that
    // id became, or else the driver's own template with the id. Of entries that repeat an id the first imported leads.
    const became = new Map(list.map(({id}) => [id, id]));
    rows.map(({entry}, index) => [entry.id, ids[index]]).reverse().forEach(([from, to]) => to && became.set(from, to));
    // The base of an entry as it is stored: {base}, or {} when it leads to no template or to the
    // stored template itself (ownId).
    const storedBase = ({base}, ownId) => {
      if (!base) return {};
      if (!root.FlexOwnTemplates.isOwnBase(base)) return Object.hasOwn(builtins, base.key) ? {base} : {};
      const id = became.get(base.id);
      return id && id !== ownId ? {base: {...base, id}} : {};
    };
    const added = [], replaced = new Map();
    rows.forEach(({entry}, index) => {
      const {imported, name, target} = checked[index];
      if (!imported) return;
      const id = ids[index];
      const template = {id, name: name.trim(), subject: entry.subject, body: entry.body, ...storedBase(entry, id)};
      if (target) replaced.set(id, template);
      else added.push(template);
    });
    return {
      list: [...list.map(template => replaced.get(template.id) ?? template), ...added],
      added, replaced: [...replaced.values()], skipped: rows.length - added.length - replaced.size,
    };
  }

  root.FlexTemplateSetImport = {match, check, apply, shownName};
})(window);
