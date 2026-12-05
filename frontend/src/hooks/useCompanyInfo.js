import { useEffect, useState } from 'react';
import api from '../api/axios';

// The company details typed in Settings > company (name, address, registration numbers), for printed papers.
export default function useCompanyInfo() {
  const [info, setInfo] = useState({});
  useEffect(() => {
    api.get('/options/company').catch(() => api.get('/settings')).then(r => setInfo(r.data || {})).catch(() => {});
  }, []);
  return info;
}
