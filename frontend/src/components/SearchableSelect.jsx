import { useState, useRef, useEffect, useMemo, Children } from 'react';
import { createPortal } from 'react-dom';
import { focusNextField } from '../utils/enterNav';

function optionText(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(optionText).join('');
  return String(node);
}

// Drop-in replacement for a native <select> (same children-as-<option> API,
// same onChange({ target: { value } }) shape) that lets the user type to
// filter the list instead of scrolling/arrowing through every option.
export default function SearchableSelect({ value, onChange, children, className = '', required, disabled, name, id }) {
  const options = useMemo(() => {
    const list = [];
    Children.forEach(children, child => {
      if (!child || !child.props) return;
      list.push({
        value: child.props.value == null ? '' : String(child.props.value),
        label: optionText(child.props.children),
        disabled: !!child.props.disabled,
      });
    });
    return list;
  }, [children]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState(null);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  const currentValue = String(value ?? '');
  const selected = currentValue ? options.find(o => o.value === currentValue) : undefined;

  const filtered = useMemo(() => {
    if (!query.trim()) return options;
    const q = query.trim().toLowerCase();
    return options.filter(o => o.value === '' || o.label.toLowerCase().includes(q));
  }, [options, query]);

  const updatePosition = () => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: r.left, width: r.width });
  };

  const openDropdown = () => {
    if (disabled) return;
    updatePosition();
    setQuery('');
    setActiveIndex(Math.max(0, options.findIndex(o => o.value === String(value ?? ''))));
    setOpen(true);
  };

  const closeDropdown = () => { setOpen(false); setQuery(''); };

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e) => {
      if (wrapRef.current && wrapRef.current.contains(e.target)) return;
      if (e.target.closest && e.target.closest('[data-searchable-select-list]')) return;
      closeDropdown();
    };
    const onScrollOrResize = () => updatePosition();
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  // While typing, highlight the first real match (the blank "— اختر —" entry
  // stays in the list but must not be what Enter picks).
  const firstMatchIndex = (q) => {
    const t = q.trim().toLowerCase();
    if (!t) return 0;
    const i = options.filter(o => o.value === '' || o.label.toLowerCase().includes(t)).findIndex(o => o.value !== '');
    return i >= 0 ? i : 0;
  };

  const advance = () => {
    const el = inputRef.current;
    if (el) setTimeout(() => focusNextField(el), 0);
  };

  const selectOption = (opt, andAdvance = false) => {
    if (!opt || opt.disabled) return;
    onChange({ target: { value: opt.value, name } });
    inputRef.current?.dispatchEvent(new CustomEvent('userchange', { bubbles: true }));
    closeDropdown();
    if (andAdvance) advance();
  };

  const handleKeyDown = (e) => {
    if (!open) {
      // an optional field left empty is skipped like any other field; only a required empty one opens its list
      if (e.key === 'Enter') { e.preventDefault(); if (currentValue || !required) advance(); else openDropdown(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); openDropdown(); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex(i => Math.min(i + 1, filtered.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const opt = filtered[activeIndex];
      // Typed text that matches nothing: stay put rather than silently clearing and skipping the field.
      if (query.trim() && (!opt || opt.value === '')) return;
      selectOption(opt, true);
    }
    else if (e.key === 'Escape') { e.preventDefault(); closeDropdown(); }
    else if (e.key === 'Tab') { closeDropdown(); }
  };

  const displayValue = open ? query : (selected ? selected.label : '');
  const placeholder = !open ? (options.find(o => o.value === '')?.label || '') : '';

  return (
    <div className="relative" ref={wrapRef}>
      <input
        ref={inputRef}
        type="text"
        name={name}
        id={id}
        className={`${className} erp-select`}
        value={displayValue}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        onFocus={openDropdown}
        onClick={openDropdown}
        onChange={e => { setQuery(e.target.value); setActiveIndex(firstMatchIndex(e.target.value)); if (!open) setOpen(true); }}
        onKeyDown={handleKeyDown}
        // leaving the field closes its list and drops half-typed text, so the box never shows words that are not its value
        onBlur={() => { if (open) closeDropdown(); }}
        autoComplete="off"
      />
      {open && pos && createPortal(
        <div
          data-searchable-select-list
          className="fixed z-[9999] bg-white border border-gray-200 rounded-lg shadow-lg max-h-60 overflow-y-auto text-sm"
          style={{ top: pos.top, left: pos.left, width: pos.width }}
        >
          {filtered.length === 0 && <div className="px-3 py-2 text-gray-400">لا توجد نتائج</div>}
          {filtered.map((opt, idx) => (
            <div
              key={opt.value + '-' + idx}
              className={`px-3 py-1.5 cursor-pointer ${idx === activeIndex ? 'bg-primary/10 text-primary' : 'hover:bg-gray-50'} ${opt.disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
              onMouseDown={e => { e.preventDefault(); selectOption(opt); }}
              onMouseEnter={() => setActiveIndex(idx)}
            >
              {opt.label || ' '}
            </div>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}
