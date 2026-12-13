import { useState, useEffect, useMemo } from 'react';
import { MdSearch } from 'react-icons/md';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import SearchableSelect from '../components/SearchableSelect';
import CustomerStatementPage from './CustomerStatementPage';
import SupplierStatementPage from './SupplierStatementPage';
import PartyStatementPage from './PartyStatementPage';

// One statement screen for every kind of account: one list with the customers and the suppliers together, each
// name followed by its kind. A party that is both a customer and a supplier (linked in the customers / suppliers
// screens) is listed once, «عميل ومورد», and gets the combined statement with the net balance. Two unlinked records
// with the same name both show up (side by side) and each has its own, separate statement.
export default function AccountStatementPage() {
  const { can } = useAuth();
  const canCustomers = can('customers', 'view');
  const canSuppliers = can('suppliers', 'view');
  const [customers, setCustomers] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [picked, setPicked] = useState('');   // 'c:12' (customer 12), 's:7' (supplier 7) or 'b:12' (customer 12 who is also a supplier)

  useEffect(() => { if (canCustomers) api.get('/customers').then(r => setCustomers(r.data)).catch(() => {}); }, [canCustomers]);
  useEffect(() => { if (canSuppliers) api.get('/suppliers').then(r => setSuppliers(r.data)).catch(() => {}); }, [canSuppliers]);

  const options = useMemo(() => {
    const supplierIds = new Set(suppliers.map(s => s.id));
    const linked = new Set(customers.filter(c => c.supplier_id && supplierIds.has(c.supplier_id)).map(c => c.supplier_id));
    return [
      ...customers.map(c => (linked.has(c.supplier_id)
        ? { value: `b:${c.id}`, name: c.name, kind: 'عميل ومورد', order: 0 }
        : { value: `c:${c.id}`, name: c.name, kind: 'عميل', order: 0 })),
      ...suppliers.filter(s => !linked.has(s.id)).map(s => ({ value: `s:${s.id}`, name: s.name, kind: 'مورد', order: 1 })),
    ].sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar') || a.order - b.order);
  }, [customers, suppliers]);

  if (!canCustomers && !canSuppliers) return null;
  const [kind, id] = picked ? picked.split(':') : [];

  return (
    <div className="space-y-4">
      <div className="min-w-[260px] max-w-md">
        <label className="form-label">الحساب (عميل أو مورد)</label>
        <SearchableSelect className="erp-input" value={picked} onChange={e => setPicked(e.target.value)}>
          <option value="">— اختر الحساب —</option>
          {options.map(o => <option key={o.value} value={o.value}>{o.name} — {o.kind}</option>)}
        </SearchableSelect>
      </div>
      {!picked && <div className="text-center py-16 text-gray-400"><MdSearch size={48} className="mx-auto mb-2 opacity-50" /><p>اختر عميل أو مورد لعرض كشف الحساب</p></div>}
      {kind === 'c' && <CustomerStatementPage key={picked} fixedId={id} />}
      {kind === 's' && <SupplierStatementPage key={picked} fixedId={id} />}
      {kind === 'b' && <PartyStatementPage key={picked} customerId={id} />}
    </div>
  );
}
