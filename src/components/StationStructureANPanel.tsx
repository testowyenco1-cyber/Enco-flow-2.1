import React, { useMemo, useState } from 'react';
import {
  SECTION_AN_LABELS,
  type Order,
  type OrderStationRecord,
  type StationSectionsAN,
} from '../types/enco';
import { canEditItemType, type UserRoleProfile } from '../types/userRole';
import {
  applySectionsANToStation,
  buildSectionsANFromStation,
} from '../../shared/domain/stationProjection';
import { Lock, ArrowUpRight } from 'lucide-react';

interface StationStructureANPanelProps {
  order: Order;
  station: OrderStationRecord;
  currentProfile: UserRoleProfile;
  onChangeStation: (updatedStation: OrderStationRecord) => void;
  onJumpToItemCard?: (itemType: string) => void;
}

type SectionKey = keyof StationSectionsAN;
const SECTION_KEYS: SectionKey[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N'];

export const StationStructureANPanel: React.FC<StationStructureANPanelProps> = ({
  order,
  station,
  currentProfile,
  onChangeStation,
  onJumpToItemCard,
}) => {
  const [activeSection, setActiveSection] = useState<SectionKey | 'ALL'>('ALL');

  const sections = useMemo<StationSectionsAN>(
    () => buildSectionsANFromStation(order, station),
    [order, station],
  );

  const canEditSection = (key: SectionKey): boolean => {
    if (currentProfile.canEditAll) return true;
    if (key === 'A') return Boolean(currentProfile.canEditOrderMetadata);
    const related = SECTION_AN_LABELS[key].relatedItemTypes;
    if (related.length === 0) return Boolean(currentProfile.canEditOrderMetadata);
    return related.some((itemType) => canEditItemType(currentProfile, itemType));
  };

  const updateSection = <K extends SectionKey>(key: K, patch: Partial<StationSectionsAN[K]>) => {
    if (!canEditSection(key)) return;
    const nextSections: StationSectionsAN = {
      ...sections,
      [key]: {
        ...sections[key],
        ...patch,
      },
    };
    const updatedStation = applySectionsANToStation(station, nextSections);
    onChangeStation(updatedStation);
  };

  const visibleSections = activeSection === 'ALL' ? SECTION_KEYS : [activeSection];

  const inputClass =
    'w-full text-xs px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-hidden focus:ring-1 focus:ring-blue-600 disabled:bg-slate-100 disabled:text-slate-500';
  const labelClass = 'block text-[11px] font-semibold text-slate-700 mb-1';
  const checkboxWrapClass =
    'inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 cursor-pointer';

  const renderSectionBody = (key: SectionKey) => {
    const editable = canEditSection(key);
    const canEditTransportDate =
      currentProfile.canEditAll ||
      currentProfile.canEditDepartureDate ||
      canEditItemType(currentProfile, 'DATA_WYJAZDU');

    switch (key) {
      case 'A':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Kod stacji w ZL</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.A.stationCode}
                onChange={(e) => updateSection('A', { stationCode: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Nazwa stacji</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.A.stationName}
                onChange={(e) => updateSection('A', { stationName: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Typ obudowy stacji</label>
              <select
                disabled={!editable}
                value={sections.A.stationType}
                onChange={(e) => updateSection('A', { stationType: e.target.value as 'BEK' | 'NZ' | '' })}
                className={inputClass}
              >
                <option value="">— Wybierz —</option>
                <option value="BEK">BEK</option>
                <option value="NZ">NZ</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Rozmiar stacji</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.A.stationSize}
                onChange={(e) => updateSection('A', { stationSize: e.target.value })}
                placeholder="np. BEK 250/350"
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Nazwa tematu (ZL)</label>
              <input type="text" disabled value={sections.A.projectName} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Klient (ZL)</label>
              <input type="text" disabled value={sections.A.client} className={inputClass} />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className={labelClass}>Uwagi handlowe do stacji</label>
              <textarea
                rows={2}
                disabled={!editable}
                value={sections.A.uwagiHandlowe}
                onChange={(e) => updateSection('A', { uwagiHandlowe: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
        );

      case 'B':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Typ obudowy</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.typObudowy}
                  onChange={(e) => updateSection('B', { typObudowy: e.target.value })}
                  placeholder="BEK / NZ"
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Rozmiar</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.rozmiar}
                  onChange={(e) => updateSection('B', { rozmiar: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Szerokość (m)</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.szerokosc}
                  onChange={(e) => updateSection('B', { szerokosc: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Głębokość (m)</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.glebokosc}
                  onChange={(e) => updateSection('B', { glebokosc: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Wysokość (m)</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.wysokosc}
                  onChange={(e) => updateSection('B', { wysokosc: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Data zlecenia obudowy</label>
                <input
                  type="date"
                  disabled={!editable}
                  value={sections.B.dataZlecenia}
                  onChange={(e) => updateSection('B', { dataZlecenia: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Data gotowości obudowy</label>
                <input
                  type="date"
                  disabled={!editable}
                  value={sections.B.dataGotowosci}
                  onChange={(e) => updateSection('B', { dataGotowosci: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Przepusty SN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.przepustySN}
                  onChange={(e) => updateSection('B', { przepustySN: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Przepusty nN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.przepustyNN}
                  onChange={(e) => updateSection('B', { przepustyNN: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Pokrywy nN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.pokrywyNN}
                  onChange={(e) => updateSection('B', { pokrywyNN: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Pokrywy SN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.pokrywySN}
                  onChange={(e) => updateSection('B', { pokrywySN: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Wkłady SN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.B.wkladkiSN}
                  onChange={(e) => updateSection('B', { wkladkiSN: e.target.value })}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.B.pokrywyNNSaWPyskowicach}
                  onChange={(e) => updateSection('B', { pokrywyNNSaWPyskowicach: e.target.checked })}
                />
                <span>Pokrywy nN w Pyskowicach</span>
              </label>
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.B.pokrywySNSaWPyskowicach}
                  onChange={(e) => updateSection('B', { pokrywySNSaWPyskowicach: e.target.checked })}
                />
                <span>Pokrywy SN w Pyskowicach</span>
              </label>
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.B.wkladkiSNSaWPyskowicach}
                  onChange={(e) => updateSection('B', { wkladkiSNSaWPyskowicach: e.target.checked })}
                />
                <span>Wkłady SN w Pyskowicach</span>
              </label>
            </div>
          </div>
        );

      case 'C':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Liczba drzwi</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.C.ilosc}
                onChange={(e) => updateSection('C', { ilosc: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Typ drzwi</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.C.typ}
                onChange={(e) => updateSection('C', { typ: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Lokalizacja</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.C.lokalizacja}
                onChange={(e) => updateSection('C', { lokalizacja: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Powiązane zamówienie PZD</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.C.numerDokumentu}
                onChange={(e) => updateSection('C', { numerDokumentu: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Dodatkowe wyposażenie drzwi</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.C.dodatkoweWyposazenie}
                onChange={(e) => updateSection('C', { dodatkoweWyposazenie: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
        );

      case 'D':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className={labelClass}>Kolor obudowy</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.D.kolorObudowy}
                onChange={(e) => updateSection('D', { kolorObudowy: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Kolor drzwi</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.D.kolorDrzwi}
                onChange={(e) => updateSection('D', { kolorDrzwi: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Kolory dodatkowe</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.D.koloryDodatkowe}
                onChange={(e) => updateSection('D', { koloryDodatkowe: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Numery RAL</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.D.numeryRal}
                onChange={(e) => updateSection('D', { numeryRal: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
          </div>
        );

      case 'E':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Wymagane opisy</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.E.wymaganeOpisy}
                onChange={(e) => updateSection('E', { wymaganeOpisy: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Sposób wykonania</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.E.sposobWykonania}
                onChange={(e) => updateSection('E', { sposobWykonania: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
        );

      case 'F':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Producent SN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.F.producent}
                  onChange={(e) => updateSection('F', { producent: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Model rozdzielnicy SN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.F.model}
                  onChange={(e) => updateSection('F', { model: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Liczba pól SN</label>
                <input
                  type="number"
                  min={1}
                  disabled={!editable}
                  value={sections.F.liczbaPol}
                  onChange={(e) => updateSection('F', { liczbaPol: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Konfiguracja pól</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.F.konfiguracjaPol}
                  onChange={(e) => updateSection('F', { konfiguracjaPol: e.target.value })}
                  placeholder="np. L-L-L-T"
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Wkładki bezpiecznikowe</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.F.wkladki}
                  onChange={(e) => updateSection('F', { wkladki: e.target.value })}
                  placeholder="np. 25 A / 4 A"
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Kombajn / inne</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.F.kombajnInne}
                  onChange={(e) => updateSection('F', { kombajnInne: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Numer seryjny SN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.F.numerSeryjny}
                  onChange={(e) => updateSection('F', { numerSeryjny: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Planowana dostawa Pyskowice</label>
                <input
                  type="date"
                  disabled={!editable}
                  value={sections.F.dataPlDostawyPyskowice}
                  onChange={(e) => updateSection('F', { dataPlDostawyPyskowice: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
            <label className={checkboxWrapClass}>
              <input
                type="checkbox"
                disabled={!editable}
                checked={sections.F.snWPyskowicach}
                onChange={(e) => updateSection('F', { snWPyskowicach: e.target.checked })}
              />
              <span>Rozdzielnica SN fizycznie na magazynie w Pyskowicach</span>
            </label>
          </div>
        );

      case 'G':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Rodzaj kabla</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.G.rodzajKabla}
                  onChange={(e) => updateSection('G', { rodzajKabla: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Typ / przekrój</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.G.typPrzekroj}
                  onChange={(e) => updateSection('G', { typPrzekroj: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Głowica strona 1</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.G.glowicaStrona1}
                  onChange={(e) => updateSection('G', { glowicaStrona1: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Głowica strona 2</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.G.glowicaStrona2}
                  onChange={(e) => updateSection('G', { glowicaStrona2: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Długość</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.G.dlugosc}
                  onChange={(e) => updateSection('G', { dlugosc: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Data zlecenia</label>
                <input
                  type="date"
                  disabled={!editable}
                  value={sections.G.dataZlecenia}
                  onChange={(e) => updateSection('G', { dataZlecenia: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Dostawa do Pyskowic</label>
                <input
                  type="date"
                  disabled={!editable}
                  value={sections.G.dataPlDostawyPyskowice}
                  onChange={(e) => updateSection('G', { dataPlDostawyPyskowice: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
            <label className={checkboxWrapClass}>
              <input
                type="checkbox"
                disabled={!editable}
                checked={sections.G.mostSNPyskowicach}
                onChange={(e) => updateSection('G', { mostSNPyskowicach: e.target.checked })}
              />
              <span>Most kablowy SN na magazynie w Pyskowicach</span>
            </label>
          </div>
        );

      case 'H':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Typ rozdzielnicy nN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.H.typRozdzielnicy}
                  onChange={(e) => updateSection('H', { typRozdzielnicy: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Liczba pól nN</label>
                <input
                  type="number"
                  min={1}
                  disabled={!editable}
                  value={sections.H.iloscPol}
                  onChange={(e) => updateSection('H', { iloscPol: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Nr NN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.H.nrNN}
                  onChange={(e) => updateSection('H', { nrNN: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Kategoria NN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.H.kategoria}
                  onChange={(e) => updateSection('H', { kategoria: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>CPZ, SZK (kpl)</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.H.cpzSzkKpl}
                  onChange={(e) => updateSection('H', { cpzSzkKpl: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Dostawca NN</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.H.dostawca}
                  onChange={(e) => updateSection('H', { dostawca: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Gotowość Płochocińska</label>
                <input
                  type="date"
                  disabled={!editable}
                  value={sections.H.dataGotowosciFakt}
                  onChange={(e) => updateSection('H', { dataGotowosciFakt: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Dostawa do Pyskowic</label>
                <input
                  type="date"
                  disabled={!editable}
                  value={sections.H.dataPlDostawyPyskowice}
                  onChange={(e) => updateSection('H', { dataPlDostawyPyskowice: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
            <label className={checkboxWrapClass}>
              <input
                type="checkbox"
                disabled={!editable}
                checked={sections.H.nnWPyskowicach}
                onChange={(e) => updateSection('H', { nnWPyskowicach: e.target.checked })}
              />
              <span>Rozdzielnica nN na magazynie w Pyskowicach</span>
            </label>
          </div>
        );

      case 'I':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Tablica pomiarowa — kategoria</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.I.tablicaKategoria}
                  onChange={(e) => updateSection('I', { tablicaKategoria: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>RPW — kategoria</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.I.rpwKategoria}
                  onChange={(e) => updateSection('I', { rpwKategoria: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Wskaźniki zwarć — typ</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.I.wskaznikiTyp}
                  onChange={(e) => updateSection('I', { wskaznikiTyp: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Wskaźniki zwarć — ilość</label>
                <input
                  type="number"
                  min={0}
                  disabled={!editable}
                  value={sections.I.wskaznikiIlosc}
                  onChange={(e) => updateSection('I', { wskaznikiIlosc: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.I.tablicaWPyskowicach}
                  onChange={(e) => updateSection('I', { tablicaWPyskowicach: e.target.checked })}
                />
                <span>Tablica pomiarowa w Pyskowicach</span>
              </label>
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.I.rpwWPyskowicach}
                  onChange={(e) => updateSection('I', { rpwWPyskowicach: e.target.checked })}
                />
                <span>RPW w Pyskowicach</span>
              </label>
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.I.wskaznikiWPyskowicach}
                  onChange={(e) => updateSection('I', { wskaznikiWPyskowicach: e.target.checked })}
                />
                <span>Wskaźniki zwarć w Pyskowicach</span>
              </label>
            </div>
          </div>
        );

      case 'J':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Typ szafki telemechaniki</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.J.typ}
                  onChange={(e) => updateSection('J', { typ: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Typ sterownika</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.J.typSterownika}
                  onChange={(e) => updateSection('J', { typSterownika: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Sensory napięciowe</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.J.sensoryNapieciowe}
                  onChange={(e) => updateSection('J', { sensoryNapieciowe: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Wyposażenie telemechaniki</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.J.wyposazenie}
                  onChange={(e) => updateSection('J', { wyposazenie: e.target.value })}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.J.szafkaWPyskowicach}
                  onChange={(e) => updateSection('J', { szafkaWPyskowicach: e.target.checked })}
                />
                <span>Szafka w Pyskowicach</span>
              </label>
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.J.akumulatorWPyskowicach}
                  onChange={(e) => updateSection('J', { akumulatorWPyskowicach: e.target.checked })}
                />
                <span>Akumulator w Pyskowicach</span>
              </label>
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.J.masztAntenaWPyskowicach}
                  onChange={(e) => updateSection('J', { masztAntenaWPyskowicach: e.target.checked })}
                />
                <span>Maszt / antena w Pyskowicach</span>
              </label>
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.J.sensoryNapiecioweWPyskowicach}
                  onChange={(e) => updateSection('J', { sensoryNapiecioweWPyskowicach: e.target.checked })}
                />
                <span>Sensory w Pyskowicach</span>
              </label>
            </div>
          </div>
        );

      case 'K':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className={labelClass}>Transformator — producent</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.K.trafoProducent}
                  onChange={(e) => updateSection('K', { trafoProducent: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Transformator — typ</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.K.trafoTyp}
                  onChange={(e) => updateSection('K', { trafoTyp: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Moc znamionowa (kVA)</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.K.trafoMocKVA}
                  onChange={(e) => updateSection('K', { trafoMocKVA: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Nr seryjny transformatora</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.K.trafoNumerSeryjny}
                  onChange={(e) => updateSection('K', { trafoNumerSeryjny: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Trafo potrzeb własnych (VA)</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.K.tpwVa}
                  onChange={(e) => updateSection('K', { tpwVa: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Nr seryjny TPW</label>
                <input
                  type="text"
                  disabled={!editable}
                  value={sections.K.tpwNumerSeryjny}
                  onChange={(e) => updateSection('K', { tpwNumerSeryjny: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.K.trafoWPyskowicach}
                  onChange={(e) => updateSection('K', { trafoWPyskowicach: e.target.checked })}
                />
                <span>Transformator główny w Pyskowicach</span>
              </label>
              <label className={checkboxWrapClass}>
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={sections.K.tpwWPyskowicach}
                  onChange={(e) => updateSection('K', { tpwWPyskowicach: e.target.checked })}
                />
                <span>Trafo potrzeb własnych w Pyskowicach</span>
              </label>
            </div>
          </div>
        );

      case 'L':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className={labelClass}>Wysłanie rysunków do akceptacji</label>
              <input
                type="date"
                disabled={!editable}
                value={sections.L.rysDataWyslania}
                onChange={(e) => updateSection('L', { rysDataWyslania: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Data akceptacji rysunków</label>
              <input
                type="date"
                disabled={!editable}
                value={sections.L.rysDataAkceptacji}
                onChange={(e) => updateSection('L', { rysDataAkceptacji: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Status dokumentacji powykonawczej</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.L.powStatusDokumentacji}
                onChange={(e) => updateSection('L', { powStatusDokumentacji: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Data gotowości powykonawczej</label>
              <input
                type="date"
                disabled={!editable}
                value={sections.L.powDataZakonczenia}
                onChange={(e) => updateSection('L', { powDataZakonczenia: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
          </div>
        );

      case 'M':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Data zapytania SERWISPOL</label>
              <input
                type="date"
                disabled={!editable}
                value={sections.M.zapDataZapytania}
                onChange={(e) => updateSection('M', { zapDataZapytania: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Data zamówienia SERWISPOL</label>
              <input
                type="date"
                disabled={!editable}
                value={sections.M.zamDataZamowienia}
                onChange={(e) => updateSection('M', { zamDataZamowienia: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Uzgodniony termin SERWISPOL</label>
              <input
                type="date"
                disabled={!editable}
                value={sections.M.zamUzgodnionyTermin}
                onChange={(e) => updateSection('M', { zamUzgodnionyTermin: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Zakres zlecenia montażu</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.M.montazZakres}
                onChange={(e) => updateSection('M', { montazZakres: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Data zlecenia montażu</label>
              <input
                type="date"
                disabled={!editable}
                value={sections.M.montazDataZlecenia}
                onChange={(e) => updateSection('M', { montazDataZlecenia: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
          </div>
        );

      case 'N':
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>Planowana data wyjazdu / transportu</label>
              <input
                type="date"
                disabled={!canEditTransportDate}
                value={sections.N.dataTransportu}
                onChange={(e) => updateSection('N', { dataTransportu: e.target.value })}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Przewoźnik</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.N.przewoznik}
                onChange={(e) => updateSection('N', { przewoznik: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Adres dostawy</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.N.adresDostawy}
                onChange={(e) => updateSection('N', { adresDostawy: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Wyposażenie dodatkowe (opis)</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.N.dodatkoweOpis}
                onChange={(e) => updateSection('N', { dodatkoweOpis: e.target.value })}
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Specyfikacja dodatkowa</label>
              <input
                type="text"
                disabled={!editable}
                value={sections.N.dodatkoweSpecyfikacja}
                onChange={(e) => updateSection('N', { dodatkoweSpecyfikacja: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
        );
    }
  };

  return (
    <div className="space-y-4">
      {/* Section selector strip */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2">
        <button
          type="button"
          onClick={() => setActiveSection('ALL')}
          className={`px-3 py-1.5 text-xs rounded-lg transition-colors cursor-pointer ${
            activeSection === 'ALL'
              ? 'bg-slate-900 text-white font-semibold'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
          }`}
        >
          Wszystkie sekcje (A–N)
        </button>
        {SECTION_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveSection(key)}
            title={SECTION_AN_LABELS[key].title}
            className={`px-2.5 py-1.5 text-xs font-mono rounded-lg transition-colors cursor-pointer ${
              activeSection === key
                ? 'bg-blue-600 text-white font-bold'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            {key}
          </button>
        ))}
      </div>

      {/* Sections list */}
      <div className="space-y-4">
        {visibleSections.map((key) => {
          const meta = SECTION_AN_LABELS[key];
          const editable = canEditSection(key);
          const primaryRelatedType = meta.relatedItemTypes[0];
          return (
            <section key={key} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-50 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    <span className="font-mono text-blue-700 mr-2">{meta.code}.</span>
                    {meta.title}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">{meta.subtitle}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!editable && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                      <Lock className="w-3 h-3" />
                      <span>Tylko podgląd</span>
                    </span>
                  )}
                  {primaryRelatedType && onJumpToItemCard && (
                    <button
                      type="button"
                      onClick={() => onJumpToItemCard(primaryRelatedType)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md cursor-pointer"
                    >
                      <span>Karta elementu</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="p-4">{renderSectionBody(key)}</div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
