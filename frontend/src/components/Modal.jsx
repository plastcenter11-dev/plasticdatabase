import { useEffect, useRef } from 'react';
import { recordVersions } from '../utils/recordVersions';

// Every entry screen. Once the user changes anything in it the card is marked `data-dirty`, and closing it
// (the × or a «إلغاء» button, see utils/unsavedGuard.js) or leaving the page then asks first. A custom
// "userchange" event is how the searchable lists report a choice made with the mouse.
export default function Modal({ title, onClose, children, width = 'max-w-lg', zIndex = 50 }) {
  const card = useRef(null);
  // the versions of the records as they were when this window opened (a save sends them, see utils/recordVersions.js)
  useEffect(() => { const id = recordVersions.openWindow(); return () => recordVersions.closeWindow(id); }, []);
  useEffect(() => {
    const el = card.current;
    if (!el) return undefined;
    const mark = () => el.setAttribute('data-dirty', '');
    const events = ['input', 'change', 'userchange'];
    events.forEach(ev => el.addEventListener(ev, mark));
    return () => events.forEach(ev => el.removeEventListener(ev, mark));
  }, []);
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black/40" style={{ zIndex }}>
      <div ref={card} data-modal-card className={`bg-white rounded-xl shadow-xl w-full ${width} mx-4 max-h-[90dvh] overflow-y-auto`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b">
          <h2 className="font-bold text-gray-800">{title}</h2>
          <button onClick={onClose} data-modal-close className="text-gray-400 hover:text-gray-600 text-xl cursor-pointer">&times;</button>
        </div>
        <div className="p-5" data-enter-scope>{children}</div>
      </div>
    </div>
  );
}
