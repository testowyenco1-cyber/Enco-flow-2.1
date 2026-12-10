import type { OrderRecord, OrderStationRecord, StationSectionsAN } from '../types/station.ts';
import { ITEM_DEFINITIONS } from './itemRegistry.ts';

export type BomRuleOperator =
  | 'equals'
  | 'notEquals'
  | 'contains'
  | 'in'
  | 'truthy'
  | 'notEmpty'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte';

export interface BomRuleCondition {
  field: string;
  operator: BomRuleOperator;
  value?: string | number | boolean | Array<string | number | boolean>;
}

export interface BomRuleOutput {
  componentCode: string;
  name: string;
  category: 'apparatus' | 'material' | 'accessory' | 'service';
  quantity: number;
  unit: string;
  note?: string;
}

export interface BomRule {
  id: string;
  name: string;
  description: string;
  sourceReference: string;
  enabled: boolean;
  conditions: BomRuleCondition[];
  outputs: BomRuleOutput[];
}

export interface BomRuleSet {
  id: string;
  title: string;
  version: number;
  status: 'DRAFT' | 'ACTIVE' | 'SUPERSEDED';
  sourceDescription: string;
  rules: BomRule[];
  createdAt?: string;
  createdBy?: string;
  publishedAt?: string;
  publishedBy?: string;
}

export interface BomManualException {
  id: string;
  action: 'ADD' | 'EXCLUDE';
  reason: string;
  targetLineId?: string;
  line?: BomRuleOutput;
}

export interface BomEvidence {
  field: string;
  value: unknown;
}

export interface BomLine {
  id: string;
  componentCode: string;
  name: string;
  category: BomRuleOutput['category'];
  quantity: number;
  unit: string;
  note: string;
  generatedBy: 'RULE' | 'MANUAL';
  ruleId?: string;
  ruleName?: string;
  sourceReference?: string;
  evidence: BomEvidence[];
  isExcluded: boolean;
  exclusionReason?: string;
}

export interface BomDiff {
  added: BomLine[];
  removed: BomLine[];
  changed: Array<{
    lineId: string;
    before: BomLine;
    after: BomLine;
  }>;
}

export interface BomCalculationResult {
  orderId: string;
  orderNumber: string;
  stationId: string;
  stationCode: string;
  ruleSetId: string;
  ruleSetVersion: number;
  inputSnapshot: {
    sectionsAN: StationSectionsAN;
    items: OrderStationRecord['items'];
    stationType: string;
    stationSize: string;
  };
  lines: BomLine[];
  manualExceptions: BomManualException[];
  diff: BomDiff;
}

export class BomRuleValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BomRuleValidationError';
  }
}

const ITEM_TYPES = new Set(ITEM_DEFINITIONS.map((entry) => entry.type));
const OPERATORS = new Set<BomRuleOperator>([
  'equals', 'notEquals', 'contains', 'in', 'truthy', 'notEmpty', 'gt', 'gte', 'lt', 'lte',
]);
const OUTPUT_CATEGORIES = new Set<BomRuleOutput['category']>(['apparatus', 'material', 'accessory', 'service']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeText(value: unknown): string {
  return String(value ?? '').trim();
}

const SECTION_FIELD_NAMES: Record<keyof StationSectionsAN, Set<string>> = {
  A: new Set(['stationCode', 'stationName', 'stationType', 'stationSize', 'projectName', 'client', 'uwagiHandlowe']),
  B: new Set(['typObudowy', 'rozmiar', 'szerokosc', 'glebokosc', 'wysokosc', 'dataZlecenia', 'dataGotowosci', 'przepustyNN', 'przepustySN', 'pokrywyNN', 'pokrywyNNSaWPyskowicach', 'pokrywySN', 'pokrywySNSaWPyskowicach', 'wkladkiSN', 'wkladkiSNSaWPyskowicach']),
  C: new Set(['ilosc', 'typ', 'lokalizacja', 'dodatkoweWyposazenie', 'numerDokumentu']),
  D: new Set(['kolorObudowy', 'kolorDrzwi', 'koloryDodatkowe', 'numeryRal']),
  E: new Set(['wymaganeOpisy', 'sposobWykonania']),
  F: new Set(['producent', 'model', 'liczbaPol', 'konfiguracjaPol', 'numerSeryjny', 'parametryTechniczne', 'wkladki', 'kombajnInne', 'dataDostawyPlan', 'dataDostawyFakt', 'dataPlDostawyPyskowice', 'snWPyskowicach']),
  G: new Set(['rodzajKabla', 'typPrzekroj', 'dlugosc', 'glowicaStrona1', 'glowicaStrona2', 'dataZlecenia', 'dataPlDostawyPyskowice', 'mostSNPyskowicach']),
  H: new Set(['typRozdzielnicy', 'iloscPol', 'nrNN', 'kategoria', 'dostawca', 'wyposazenieDodatkowe', 'cpzSzkKpl', 'dataGotowosciFakt', 'dataPlDostawyPyskowice', 'nnWPyskowicach']),
  I: new Set(['tablicaKategoria', 'tablicaWPyskowicach', 'rpwKategoria', 'rpwWPyskowicach', 'wskaznikiTyp', 'wskaznikiIlosc', 'wskaznikiWPyskowicach']),
  J: new Set(['typ', 'typSterownika', 'wyposazenie', 'zakres', 'informacjeTechniczne', 'dokumentacjaWyslanaDoUzgodnienia', 'sensoryNapieciowe', 'szafkaWPyskowicach', 'akumulatorWPyskowicach', 'masztAntenaWPyskowicach', 'sensoryNapiecioweWPyskowicach']),
  K: new Set(['trafoProducent', 'trafoTyp', 'trafoMocKVA', 'trafoNumerSeryjny', 'trafoDataDostawyPlan', 'trafoDataPlDostawyPyskowice', 'trafoWPyskowicach', 'tpwVa', 'tpwNumerSeryjny', 'tpwWPyskowicach']),
  L: new Set(['rysDataWyslania', 'rysDataAkceptacji', 'rysInformacjeOZmianach', 'powStatusDokumentacji', 'powDataZakonczenia', 'powDataWysylkiDTR', 'powDataPrzekazaniaDokumentacji']),
  M: new Set(['zapDataZapytania', 'zapZakresUslugi', 'zapInformacjeOWycenie', 'zamDataZamowienia', 'zamZakresUslugi', 'zamUzgodnionyTermin', 'zamInformacjeDotyczaceWykonania', 'montazZakres', 'montazDataZlecenia']),
  N: new Set(['dataTransportu', 'przewoznik', 'adresDostawy', 'kontaktNaBudowie', 'kilometry', 'cenaTransportu', 'numerFaktury', 'dodatkoweOpis', 'dodatkoweSpecyfikacja']),
};

function isSafeFieldPath(field: string): boolean {
  if (
    !field ||
    field.length > 180 ||
    field.split('.').some((part) => !part || ['__proto__', 'prototype', 'constructor'].includes(part))
  ) return false;

  if (/^station\.(stationCode|stationName|stationType|stationSize)$/.test(field)) return true;

  const sectionMatch = field.match(/^sectionsAN\.([A-N])\.([A-Za-z][A-Za-z0-9_]*)$/);
  if (sectionMatch) {
    return SECTION_FIELD_NAMES[sectionMatch[1] as keyof StationSectionsAN].has(sectionMatch[2]);
  }

  const itemMatch = field.match(/^items\.([A-Z0-9_]+)\.(status|name|details\.([A-Za-z][A-Za-z0-9_]*))$/);
  return Boolean(itemMatch && ITEM_TYPES.has(itemMatch[1]));
}

function readField(context: Record<string, any>, path: string): unknown {
  return path.split('.').reduce<unknown>((current, part) => {
    if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, part)) return undefined;
    return current[part];
  }, context);
}

function evaluateCondition(value: unknown, condition: BomRuleCondition): boolean {
  const expected = condition.value;
  switch (condition.operator) {
    case 'equals':
      return String(value ?? '') === String(expected ?? '');
    case 'notEquals':
      return String(value ?? '') !== String(expected ?? '');
    case 'contains': {
      if (Array.isArray(value)) {
        return value.some((entry) => String(entry).includes(String(expected ?? '')));
      }
      const actualText = String(value ?? '').toLocaleLowerCase('pl-PL');
      const expectedText = String(expected ?? '').toLocaleLowerCase('pl-PL');
      return actualText.includes(expectedText);
    }
    case 'in':
      return Array.isArray(expected) && expected.some((entry) => String(entry) === String(value ?? ''));
    case 'truthy':
      return Boolean(value);
    case 'notEmpty':
      return Array.isArray(value) ? value.length > 0 : String(value ?? '').trim().length > 0;
    case 'gt':
      return Number(value) > Number(expected);
    case 'gte':
      return Number(value) >= Number(expected);
    case 'lt':
      return Number(value) < Number(expected);
    case 'lte':
      return Number(value) <= Number(expected);
    default:
      return false;
  }
}

function validateCondition(condition: unknown, ruleId: string): BomRuleCondition {
  if (!isRecord(condition)) throw new BomRuleValidationError(`Reguła „${ruleId}” zawiera nieprawidłowy warunek.`);
  const field = normalizeText(condition.field);
  const operator = normalizeText(condition.operator) as BomRuleOperator;
  if (!isSafeFieldPath(field)) {
    throw new BomRuleValidationError(`Reguła „${ruleId}” odwołuje się do niedozwolonego pola „${field}”.`);
  }
  if (!OPERATORS.has(operator)) {
    throw new BomRuleValidationError(`Reguła „${ruleId}” zawiera nieznany operator „${operator}”.`);
  }
  if (!['truthy', 'notEmpty'].includes(operator) && condition.value === undefined) {
    throw new BomRuleValidationError(`Reguła „${ruleId}” musi podać wartość warunku.`);
  }
  if (operator === 'in' && !Array.isArray(condition.value)) {
    throw new BomRuleValidationError(`Warunek „in” w regule „${ruleId}” wymaga listy wartości.`);
  }
  return {
    field,
    operator,
    ...(condition.value !== undefined ? { value: condition.value as BomRuleCondition['value'] } : {}),
  };
}

function validateOutput(output: unknown, ruleId: string): BomRuleOutput {
  if (!isRecord(output)) throw new BomRuleValidationError(`Reguła „${ruleId}” zawiera nieprawidłową pozycję BOM.`);
  const componentCode = normalizeText(output.componentCode);
  const name = normalizeText(output.name);
  const category = normalizeText(output.category) as BomRuleOutput['category'];
  const unit = normalizeText(output.unit);
  const quantity = Number(output.quantity);
  if (!componentCode || componentCode.length > 120 || !/^[A-Za-z0-9._/-]+$/.test(componentCode)) {
    throw new BomRuleValidationError(`Reguła „${ruleId}” zawiera nieprawidłowy kod komponentu.`);
  }
  if (!name || name.length > 300 || !unit || unit.length > 40 || !OUTPUT_CATEGORIES.has(category)) {
    throw new BomRuleValidationError(`Reguła „${ruleId}” zawiera nieprawidłowy opis, kategorię lub jednostkę komponentu.`);
  }
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) {
    throw new BomRuleValidationError(`Ilość komponentu „${componentCode}” musi być większa od zera.`);
  }
  const note = output.note === undefined ? '' : normalizeText(output.note);
  if (note.length > 500) throw new BomRuleValidationError(`Uwagi komponentu „${componentCode}” są zbyt długie.`);
  return { componentCode, name, category, quantity, unit, ...(note ? { note } : {}) };
}

export function validateBomRuleSet(input: unknown): Omit<BomRuleSet, 'id' | 'version' | 'status' | 'createdAt' | 'createdBy' | 'publishedAt' | 'publishedBy'> {
  if (!isRecord(input)) throw new BomRuleValidationError('Nieprawidłowa struktura zestawu reguł BOM.');
  const title = normalizeText(input.title);
  const sourceDescription = normalizeText(input.sourceDescription);
  if (!title || title.length > 160) throw new BomRuleValidationError('Nazwa zestawu reguł BOM jest wymagana (maksymalnie 160 znaków).');
  if (!sourceDescription || sourceDescription.length > 2000) throw new BomRuleValidationError('Opis źródła reguł BOM jest wymagany (maksymalnie 2000 znaków).');
  if (!Array.isArray(input.rules) || input.rules.length > 500) throw new BomRuleValidationError('Zestaw reguł BOM musi zawierać listę (maksymalnie 500) reguł.');

  const seen = new Set<string>();
  const rules = input.rules.map((candidate): BomRule => {
    if (!isRecord(candidate)) throw new BomRuleValidationError('Każda reguła BOM musi być obiektem.');
    const id = normalizeText(candidate.id);
    const name = normalizeText(candidate.name);
    const description = normalizeText(candidate.description);
    const sourceReference = normalizeText(candidate.sourceReference);
    if (!id || id.length > 100 || !/^[A-Za-z0-9_-]+$/.test(id) || seen.has(id)) {
      throw new BomRuleValidationError('Identyfikatory reguł BOM muszą być prawidłowe i unikalne.');
    }
    seen.add(id);
    if (!name || name.length > 160) throw new BomRuleValidationError(`Reguła „${id}” musi mieć nazwę.`);
    if (description.length > 1000 || !sourceReference || sourceReference.length > 500) {
      throw new BomRuleValidationError(`Reguła „${id}” musi mieć źródło pochodzenia (maksymalnie 500 znaków); sprawdź też długość opisu.`);
    }
    if (!Array.isArray(candidate.conditions) || candidate.conditions.length > 100) {
      throw new BomRuleValidationError(`Reguła „${id}” musi zawierać listę warunków.`);
    }
    if (!Array.isArray(candidate.outputs) || candidate.outputs.length < 1 || candidate.outputs.length > 100) {
      throw new BomRuleValidationError(`Reguła „${id}” musi generować od 1 do 100 pozycji BOM.`);
    }
    return {
      id,
      name,
      description,
      sourceReference,
      enabled: candidate.enabled !== false,
      conditions: candidate.conditions.map((condition) => validateCondition(condition, id)),
      outputs: candidate.outputs.map((output) => validateOutput(output, id)),
    };
  });

  return { title, sourceDescription, rules };
}

export function validateBomManualException(input: unknown): BomManualException {
  if (!isRecord(input)) throw new BomRuleValidationError('Nieprawidłowa struktura ręcznego wyjątku BOM.');
  const id = normalizeText(input.id);
  const action = normalizeText(input.action);
  const reason = normalizeText(input.reason);
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
    throw new BomRuleValidationError('Ręczny wyjątek BOM musi mieć prawidłowy identyfikator.');
  }
  if (!reason || reason.length > 500) {
    throw new BomRuleValidationError('Każdy ręczny wyjątek BOM wymaga uzasadnienia (maksymalnie 500 znaków).');
  }
  if (action === 'EXCLUDE') {
    const targetLineId = normalizeText(input.targetLineId);
    if (!targetLineId || targetLineId.length > 220) {
      throw new BomRuleValidationError('Wyjątek EXCLUDE musi wskazywać identyfikator pozycji BOM.');
    }
    return { id, action: 'EXCLUDE', targetLineId, reason };
  }
  if (action === 'ADD') {
    return {
      id,
      action: 'ADD',
      reason,
      line: validateOutput(input.line, id),
    };
  }
  throw new BomRuleValidationError(`Nieznany typ ręcznego wyjątku BOM: „${action}”.`);
}

function compareLine(before: BomLine, after: BomLine): boolean {
  return before.quantity !== after.quantity
    || before.name !== after.name
    || before.unit !== after.unit
    || before.category !== after.category
    || before.isExcluded !== after.isExcluded;
}

function buildDiff(previousLines: BomLine[], nextLines: BomLine[]): BomDiff {
  const previous = new Map(previousLines.filter((line) => !line.isExcluded).map((line) => [line.id, line]));
  const next = new Map(nextLines.filter((line) => !line.isExcluded).map((line) => [line.id, line]));
  const added: BomLine[] = [];
  const removed: BomLine[] = [];
  const changed: BomDiff['changed'] = [];

  for (const [id, line] of next) {
    const old = previous.get(id);
    if (!old) added.push(line);
    else if (compareLine(old, line)) changed.push({ lineId: id, before: old, after: line });
  }
  for (const [id, line] of previous) {
    if (!next.has(id)) removed.push(line);
  }
  return { added, removed, changed };
}

export function calculateBom(
  ruleSet: BomRuleSet,
  order: OrderRecord,
  station: OrderStationRecord,
  manualExceptions: BomManualException[] = [],
  previousLines: BomLine[] = [],
): BomCalculationResult {
  const validated = validateBomRuleSet(ruleSet);
  if (ruleSet.status !== 'ACTIVE') {
    throw new BomRuleValidationError('Do obliczenia BOM można użyć wyłącznie opublikowanej wersji reguł.');
  }
  if (!order.stations?.some((entry) => entry.id === station.id && entry.orderId === order.id)) {
    throw new BomRuleValidationError('Wskazana stacja nie należy do wybranego zlecenia.');
  }

  const itemsByType: Record<string, any> = {};
  for (const item of station.items || []) {
    itemsByType[item.type] = item;
  }
  const context: Record<string, any> = {
    order: { id: order.id, orderNumber: order.orderNumber, client: order.client, projectName: order.projectName },
    station: {
      id: station.id,
      stationCode: station.stationCode,
      stationName: station.stationName,
      stationType: station.stationType,
      stationSize: station.stationSize,
    },
    sectionsAN: station.sectionsAN,
    items: itemsByType,
  };

  const lines: BomLine[] = [];
  for (const rule of validated.rules) {
    if (!rule.enabled) continue;
    const evidence = rule.conditions.map((condition) => ({
      field: condition.field,
      value: readField(context, condition.field),
    }));
    if (!rule.conditions.every((condition, index) => evaluateCondition(evidence[index].value, condition))) continue;

    for (const output of rule.outputs) {
      lines.push({
        id: `rule:${rule.id}:${output.componentCode}`,
        componentCode: output.componentCode,
        name: output.name,
        category: output.category,
        quantity: output.quantity,
        unit: output.unit,
        note: output.note || '',
        generatedBy: 'RULE',
        ruleId: rule.id,
        ruleName: rule.name,
        sourceReference: rule.sourceReference,
        evidence,
        isExcluded: false,
      });
    }
  }

  const exceptionIds = new Set<string>();
  for (const exception of manualExceptions) {
    if (!isRecord(exception) || !/^[A-Za-z0-9_-]{1,100}$/.test(exception.id) || exceptionIds.has(exception.id)) {
      throw new BomRuleValidationError('Ręczne wyjątki BOM muszą mieć unikalne, prawidłowe identyfikatory.');
    }
    exceptionIds.add(exception.id);
    const reason = normalizeText(exception.reason);
    if (!reason || reason.length > 500) throw new BomRuleValidationError('Każdy ręczny wyjątek BOM wymaga uzasadnienia (maksymalnie 500 znaków).');

    if (exception.action === 'EXCLUDE') {
      const targetLineId = normalizeText(exception.targetLineId);
      const target = lines.find((line) => line.id === targetLineId);
      if (!target) throw new BomRuleValidationError(`Nie znaleziono pozycji BOM do wyłączenia: „${targetLineId}”.`);
      if (target.isExcluded) throw new BomRuleValidationError(`Pozycja BOM „${targetLineId}” jest już wyłączona.`);
      target.isExcluded = true;
      target.exclusionReason = reason;
      continue;
    }

    if (exception.action === 'ADD') {
      const output = validateOutput(exception.line, exception.id);
      lines.push({
        id: `manual:${exception.id}`,
        ...output,
        note: output.note ? `${output.note} · Wyjątek ręczny: ${reason}` : `Wyjątek ręczny: ${reason}`,
        generatedBy: 'MANUAL',
        evidence: [],
        isExcluded: false,
      });
      continue;
    }

    throw new BomRuleValidationError(`Nieznany typ ręcznego wyjątku BOM: „${String(exception.action)}”.`);
  }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    stationId: station.id,
    stationCode: station.stationCode,
    ruleSetId: ruleSet.id,
    ruleSetVersion: ruleSet.version,
    inputSnapshot: {
      sectionsAN: JSON.parse(JSON.stringify(station.sectionsAN)),
      items: JSON.parse(JSON.stringify(station.items || [])),
      stationType: station.stationType,
      stationSize: station.stationSize,
    },
    lines,
    manualExceptions: JSON.parse(JSON.stringify(manualExceptions)),
    diff: buildDiff(previousLines, lines),
  };
}
