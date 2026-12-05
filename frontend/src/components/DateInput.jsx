import { useEffect, useRef, useState } from 'react';
import { MdCalendarToday } from 'react-icons/md';
import { fmtDate, parseTypedDate } from '../utils/dates';
import { focusNextField } from '../utils/enterNav';

// Drop-in for <input type="date">: same value (yyyy-mm-dd) and onChange({ target: { value } }), but it always
// shows and takes day/month/year, whatever language the browser is set to (a browser in English showed 12/05/2026
// for 5 December). The calendar button opens the browser's own date picker.
// Typing: 5/12/2026, 5-12-26, 05122026, or just 5/12 (this year) - completed when leaving the field or on Enter.
// A day that does not exist (31/04, 29/02/2026) is refused with a message and the form cannot be saved with it.
export default function DateInput({ value, onChange, className = '', required, disabled, min, max, name, id, title, placeholder }) {
  const [text, setText] = useState(fmtDate(value));
  const [bad, setBad] = useState(false);
  const inputRef = useRef(null);
  const pickerRef = useRef(null);

  // the value changed from outside (a new form, a copied document, the picker)
  useEffect(() => {
    if (parseTypedDate(text) !== (value || null)) { setText(fmtDate(value)); setBad(false); inputRef.current?.setCustomValidity(''); }
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  const emit = (iso) => onChange?.({ target: { value: iso, name } });

  const commit = () => {
    const el = inputRef.current;
    if (!text.trim()) { setBad(false); el?.setCustomValidity(''); if (value) emit(''); return true; }
    const iso = parseTypedDate(text);
    let msg = '';
    if (!iso) msg = 'التاريخ غير صحيح: اكتبه يوم/شهر/سنة، مثلًا 05/12/2026';
    else if (min && iso < min) msg = `التاريخ لا يكون قبل ${fmtDate(min)}`;
    else if (max && iso > max) msg = `التاريخ لا يكون بعد ${fmtDate(max)}`;
    setBad(!!msg);
    el?.setCustomValidity(msg);
    if (msg) return false;
    setText(fmtDate(iso));
    if (iso !== value) emit(iso);
    return true;
  };

  // Enter: a good date moves on to the next field; a wrong one keeps the cursor here and says what is wrong
  const onKey = (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (commit()) focusNextField(e.currentTarget, e.shiftKey ? -1 : 1);
    else e.currentTarget.reportValidity();
  };

  // while typing digits only, the slashes are put in for the person: 0512 -> 05/12/
  const onType = (e) => {
    let v = e.target.value.replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
    const grew = v.length > text.length;
    if (grew && /^\d{2}$/.test(v)) v += '/';
    else if (grew && /^\d{2}\/\d{2}$/.test(v)) v += '/';
    setText(v.slice(0, 10));
    if (bad) { setBad(false); inputRef.current?.setCustomValidity(''); }
  };

  const openPicker = () => {
    const p = pickerRef.current;
    if (!p || disabled) return;
    try { p.showPicker(); } catch { p.focus(); p.click(); }
  };

  return (
    <div className="relative">
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        dir="ltr"
        name={name}
        id={id}
        title={bad ? inputRef.current?.validationMessage : title}
        className={`${className} pl-8 text-right ${bad ? '!border-red-500 !bg-red-50' : ''}`}
        value={text}
        placeholder={placeholder || 'يوم/شهر/سنة'}
        required={required}
        disabled={disabled}
        onChange={onType}
        onBlur={commit}
        onKeyDown={onKey}
        data-enter-self=""
        autoComplete="off"
      />
      <button type="button" tabIndex={-1} onClick={openPicker} disabled={disabled}
        className="absolute left-1.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-primary disabled:opacity-40" title="اختر من التقويم">
        <MdCalendarToday size={15} />
      </button>
      {/* the browser's own picker, kept out of sight and out of the Enter / Tab order */}
      <input ref={pickerRef} type="date" tabIndex={-1} aria-hidden="true" min={min} max={max} value={value || ''}
        onChange={e => { const iso = e.target.value; setText(fmtDate(iso)); setBad(false); inputRef.current?.setCustomValidity(''); emit(iso); }}
        className="absolute left-0 bottom-0 w-px h-px opacity-0 pointer-events-none" />
    </div>
  );
}
