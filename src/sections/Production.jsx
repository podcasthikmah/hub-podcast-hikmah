import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CircleCheckBig, Copy, Hourglass, Inbox, Link as LinkIcon, SquareKanban, UserPen } from 'lucide-react';
import { useData } from '../lib/store.jsx';
import { useI18n } from '../lib/i18n.jsx';
import { DL, PROD } from '../lib/schema.js';
import { deriveSchedule } from '../lib/schedule.js';
import { byOrder, copyText, cx, isUrl, parseISO } from '../lib/utils.js';
import { AddButton, ConfirmModal, FormModal, RowActions, SectionHeader, useEditor } from '../components/ui.jsx';

const COLUMNS = [
  { id: PROD.QUEUING, emoji: '📥', icon: Inbox },
  { id: PROD.EDITING, emoji: '⏳', icon: Hourglass },
  { id: PROD.DONE, emoji: '✅', icon: CircleCheckBig },
];
const statusOf = (r) => (COLUMNS.some((c) => c.id === r.status) ? r.status : PROD.QUEUING);

/** "\n\n[Disalin pada: DD/MM/YYYY HH:MM AM/PM]" */
export function copyStamp(label, d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const h12 = d.getHours() % 12 || 12;
  return `\n\n[${label}: ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(h12)}:${p(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}]`;
}

const CURRENT = '__current'; // edit mode: card whose episode is not (or no longer) in the schedule
const slotKey = (tarikh, tajuk) => `${String(tarikh || '').slice(0, 10)}|${String(tajuk || '').trim().toLowerCase()}`;

/** Episode picker options: every dated List Panel episode (Upcoming + already recorded), newest first. */
function episodeOptions(slots, values, { t, tr, fmt }) {
  const opts = slots.map((s) => ({ value: s.id, label: `${tr(s, 'tajuk')} — ${tr(s, 'panel') || '—'} (${fmt.date(s.tarikh)})` }));
  if (values._slot === CURRENT) opts.unshift({ value: CURRENT, label: `${tr(values, 'tajuk')}${values.panel ? ` — ${tr(values, 'panel')}` : ''}${values.tarikh ? ` (${fmt.date(values.tarikh)})` : ''}` });
  if (!opts.length) return [{ value: '', label: t('pt.f.noEpisodes') }];
  return [{ value: '', label: t('pt.f.pick') }, ...opts];
}

const fields = ({ t, tr, fmt }, slots, values) => [
  { name: '_slot', label: t('pt.f.tajuk'), type: 'select', required: true, options: episodeOptions(slots, values, { t, tr, fmt }), help: t('pt.f.pickHelp') },
  { name: 'panel', label: t('pt.f.panel'), type: 'readonly', display: (v) => tr(v, 'panel'), placeholder: t('pt.f.auto') },
  { name: 'tarikh', label: t('pt.f.tarikh'), type: 'readonly', display: (v) => (v.tarikh ? fmt.tarikhHari(v.tarikh) : ''), placeholder: t('pt.f.auto') },
  { name: 'status', label: t('pt.f.status'), type: 'select', options: COLUMNS.map((c) => ({ value: c.id, label: `${c.emoji} ${t(`pt.col.${c.id}`)}` })) },
  { name: 'muat_turun', label: t('pt.f.dl'), type: 'select', options: [DL.BELUM, DL.DAH].map((v) => ({ value: v, label: t(`pt.dl.${v}`) })) },
  { name: 'editor', label: t('pt.f.editor'), placeholder: t('pt.f.editorPh') },
  { name: 'gdrive_url', label: t('pt.f.drive'), type: 'url', placeholder: 'https://drive.google.com/…', help: t('pt.f.driveHelp') },
  { name: 'remark', label: t('pt.f.remark'), type: 'textarea', rows: 4, help: t('pt.f.remarkHelp') },
];

function DateBox({ tarikh }) {
  const { fmt, lang } = useI18n();
  const d = parseISO(tarikh);
  return (
    <div className="flex w-[60px] shrink-0 flex-col items-center justify-center self-start rounded-btn border border-accent/40 bg-accent/10 py-2 text-center" data-testid="pt-date">
      {d ? (
        <>
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted">{lang === 'ar' ? fmt.hari(tarikh) : fmt.hari(tarikh).slice(0, 3)}</span>
          <span className="text-2xl font-extrabold leading-none text-primary">{d.getDate()}</span>
          <span className="text-[11px] font-semibold text-muted">{lang === 'ar' ? fmt.monthShort(tarikh) : `${fmt.monthShort(tarikh)} ${String(d.getFullYear()).slice(2)}`}</span>
        </>
      ) : (
        <span className="py-2 text-lg font-bold text-muted">—</span>
      )}
    </div>
  );
}

const DL_TONE = {
  [DL.BELUM]: 'border-danger/40 bg-danger/10 text-danger',
  [DL.DAH]: 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300',
};

/** QUEUING: admin picks the download status from a badge-styled select; everyone else sees the badge. */
function DownloadBadge({ item }) {
  const { isAdmin, update } = useData();
  const { t } = useI18n();
  const v = item.muat_turun === DL.DAH ? DL.DAH : DL.BELUM;
  const cls = cx('chip border', DL_TONE[v]);
  if (!isAdmin) return <span className={cls} data-testid="pt-dl" data-value={v}>{t(`pt.dl.${v}`)}</span>;
  return (
    <select
      data-testid="pt-dl"
      data-value={v}
      aria-label={t('pt.dlLabel')}
      value={v}
      onChange={(e) => update('PRODUCTION', item.id, { muat_turun: e.target.value })}
      className={cx(cls, 'min-h-9 cursor-pointer appearance-none pe-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent')}
    >
      <option value={DL.BELUM}>{t('pt.dl.BELUM')}</option>
      <option value={DL.DAH}>{t('pt.dl.DAH')}</option>
    </select>
  );
}

function RemarkCopy({ text }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  const onCopy = async () => {
    if (!(await copyText(text + copyStamp(t('pt.copiedAt'))))) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };
  return (
    <span className="relative shrink-0">
      <button type="button" onClick={onCopy} className="btn-icon h-9 w-9 min-h-0" aria-label={t('pt.copy')} title={t('pt.copy')} data-testid="pt-copy">
        <Copy size={15} />
      </button>
      {copied && (
        <span role="status" className="absolute -top-8 end-0 whitespace-nowrap rounded-btn bg-ink px-2 py-1 text-xs font-semibold text-bg shadow-soft">
          {t('pt.copied')}
        </span>
      )}
    </span>
  );
}

function Card({ item, onEdit, onDelete }) {
  const { isAdmin, update, toast } = useData();
  const { t, tr } = useI18n();
  const status = statusOf(item);
  const idx = COLUMNS.findIndex((c) => c.id === status);
  const move = (to) => {
    const patch = { status: to };
    if (to === PROD.EDITING && !String(item.editor || '').trim()) patch.editor = 'Syahmie';
    update('PRODUCTION', item.id, patch, t('pt.moved', { col: t(`pt.col.${to}`) }));
  };
  const remark = String(item.remark || '');

  return (
    <li data-card={item.id} className={cx('card flex flex-col overflow-hidden', status === PROD.DONE && 'border-accent/40')}>
      <div className="flex gap-3 p-4">
        <DateBox tarikh={item.tarikh} />
        <div className="min-w-0 flex-1">
          <h3 dir="auto" className="text-[15px] font-bold leading-snug text-ink wrap-anywhere">{tr(item, 'tajuk')}</h3>
          {item.panel && <p dir="auto" className="mt-1 text-[13px] text-muted wrap-anywhere">{tr(item, 'panel')}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {status === PROD.QUEUING && <DownloadBadge item={item} />}
            {status === PROD.EDITING && item.editor && (
              <span className="chip bg-accent/15 text-primary" data-testid="pt-editor"><UserPen size={13} /> {t('pt.editor', { name: item.editor })}</span>
            )}
          </div>
        </div>
      </div>

      {status === PROD.DONE && (
        <div className="space-y-3 border-t border-line px-4 py-3">
          <div className="flex justify-center">
            {isUrl(item.gdrive_url) ? (
              <a
                href={item.gdrive_url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn w-full justify-center bg-accent text-on-accent hover:brightness-105 sm:w-auto"
                data-testid="pt-drive"
              >
                <LinkIcon size={16} /> {t('pt.drive')}
              </a>
            ) : (
              <span className="text-[13px] italic text-muted">{t('pt.noDrive')}</span>
            )}
          </div>
          {remark.trim() && (
            <div className="flex items-start gap-2 rounded-btn bg-ink/5 p-3">
              <p dir="auto" className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink wrap-anywhere" style={{ whiteSpace: 'pre-wrap' }} data-testid="pt-remark">
                <span className="font-semibold">{t('pt.remark')}</span> {remark}
              </p>
              <RemarkCopy text={remark} />
            </div>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-line px-2 py-1">
          {idx > 0 && (
            <button type="button" className="btn-ghost min-h-9 border-0 px-2 text-xs" onClick={() => move(COLUMNS[idx - 1].id)} title={t('pt.back', { col: t(`pt.col.${COLUMNS[idx - 1].id}`) })}>
              <ArrowLeft size={14} className="rtl:rotate-180" /> {t(`pt.col.${COLUMNS[idx - 1].id}`)}
            </button>
          )}
          {idx < COLUMNS.length - 1 && (
            <button type="button" className="btn-ghost min-h-9 border-0 px-2 text-xs font-semibold text-primary" onClick={() => move(COLUMNS[idx + 1].id)}>
              {idx === 0 ? t('pt.toEditing') : t('pt.toDone')} <ArrowRight size={14} className="rtl:rotate-180" />
            </button>
          )}
          <RowActions className="ms-auto" onEdit={onEdit} onDelete={onDelete} />
        </div>
      )}
    </li>
  );
}

export default function Production() {
  const { db, isAdmin, create, update, remove } = useData();
  const i18n = useI18n();
  const { t, tr } = i18n;
  const { editing, setEditing, deleting, setDeleting } = useEditor();
  // Episodes come from List Panel (same source as Upcoming Podcast); 'Belum Ditentukan' is excluded.
  const slots = useMemo(() => deriveSchedule(db.PANEL || [], { includePast: true }).reverse(), [db.PANEL]);
  // Load the card into the form; an existing card is matched back to its schedule slot.
  const initial = useMemo(() => {
    if (!editing) return null;
    if (!editing.id) return { ...editing, _slot: '' };
    const hit = slots.find((s) => s.id === slotKey(editing.tarikh, editing.tajuk));
    return { ...editing, _slot: hit ? hit.id : editing.tajuk ? CURRENT : '' };
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps -- snapshot when the modal opens
  const pick = (next, name) => {
    if (name === '_slot') {
      const s = slots.find((x) => x.id === next._slot);
      next = s
        ? { ...next, tajuk: s.tajuk, tajuk_ar: s.tajuk_ar, panel: s.panel, panel_ar: s.panel_ar, tarikh: s.tarikh, hari: s.hari }
        : next._slot === CURRENT ? { ...next, ...Object.fromEntries(['tajuk', 'tajuk_ar', 'panel', 'panel_ar', 'tarikh'].map((k) => [k, editing?.[k] ?? ''])) }
        : { ...next, tajuk: '', tajuk_ar: '', panel: '', panel_ar: '', tarikh: '' };
    }
    return next;
  };
  const rows = useMemo(() => [...(db.PRODUCTION || [])].sort(byOrder), [db.PRODUCTION]);
  const byCol = useMemo(() => Object.fromEntries(COLUMNS.map((c) => [c.id, rows.filter((r) => statusOf(r) === c.id)])), [rows]);

  const save = (v) => {
    // only the PRODUCTION columns go to the Sheet; the backend re-translates tajuk/panel into *_ar
    const { _slot, hari, tajuk_ar, panel_ar, ...row } = v; // eslint-disable-line no-unused-vars
    return editing?.id ? update('PRODUCTION', editing.id, row) : create('PRODUCTION', row);
  };

  return (
    <section aria-labelledby="h-production">
      <SectionHeader
        eyebrow={t('pt.eyebrow')}
        title={<span id="h-production">{t('pt.title')}</span>}
        desc={t('pt.desc')}
        action={isAdmin && <AddButton onClick={() => setEditing({ status: PROD.QUEUING, muat_turun: DL.BELUM })}>{t('pt.add')}</AddButton>}
      />

      {/* Phones: columns side by side with horizontal swipe; desktop: 3 equal columns. */}
      <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-3 lg:overflow-visible lg:px-0" data-testid="pt-board">
        {COLUMNS.map(({ id, emoji }) => (
          <div key={id} data-col={id} className="flex w-[85%] shrink-0 snap-start flex-col rounded-card border border-line bg-ink/[0.03] p-3 sm:w-[60%] lg:w-auto">
            <div className="mb-3 px-1">
              <h3 className="flex items-center gap-2 text-sm font-extrabold tracking-wide text-ink" dir="ltr">
                <span data-testid="pt-col-title" lang="en">{emoji} [ {t(`pt.col.${id}`)} ]</span>
                <span className="chip ms-auto bg-accent/15 text-primary" data-testid="pt-count">{byCol[id].length}</span>
              </h3>
              <p className="mt-0.5 text-xs text-muted">{t(`pt.colDesc.${id}`)}</p>
            </div>
            {byCol[id].length === 0 ? (
              <div className="grid flex-1 place-items-center rounded-card border border-dashed border-line px-4 py-8 text-center text-[13px] text-muted">
                <span><SquareKanban size={20} className="mx-auto mb-1 opacity-60" />{t('pt.emptyHint')}</span>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {byCol[id].map((r) => (
                  <Card key={r.id} item={r} onEdit={() => setEditing(r)} onDelete={() => setDeleting(r)} />
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>

      <FormModal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing?.id ? t('pt.edit') : t('pt.add')}
        fields={fields(i18n, slots, initial || {})}
        initial={initial}
        onChange={pick}
        onSubmit={save}
      />
      <ConfirmModal open={Boolean(deleting)} onClose={() => setDeleting(null)} onConfirm={() => remove('PRODUCTION', deleting.id)} message={t('ui.deleteNamed', { name: tr(deleting, 'tajuk') })} />
    </section>
  );
}
