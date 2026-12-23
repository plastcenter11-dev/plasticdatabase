import axios from 'axios';
import { sessionGet, sessionClear, sessionSetToken } from '../utils/session';
import { createSingleFlight, requestKey } from '../utils/singleFlight';
import { wantsInPlaceSignIn, reauth } from '../utils/reauth';
import { recordVersions, VERSION_HEADER } from '../utils/recordVersions';

const api = axios.create({ baseURL: '/api' });

// an identical write that is already on its way is not sent a second time (double click on "Save")
const baseAdapter = axios.getAdapter(api.defaults.adapter);
const once = createSingleFlight();
api.defaults.adapter = (config) => once(requestKey(config), () => baseAdapter(config));

api.interceptors.request.use(config => {
  const token = sessionGet('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  // an edit says which version of the record its form was opened on (the server refuses it if somebody changed it since)
  const version = recordVersions.versionFor(config.method, config.url);
  if (version) config.headers[VERSION_HEADER] = version;
  return config;
});

api.interceptors.response.use(
  res => {
    // the server renews a session that is being used (see middleware/auth.js)
    const fresh = res.headers?.['x-refreshed-token'];
    if (fresh) sessionSetToken(fresh);
    recordVersions.noteResponse(res.config?.method, res.config?.url, res.data);
    return res;
  },
  async err => {
    if (err.response?.status === 401) {
      // a form window is open: ask for the password right here and send the refused request again, so what was typed stays
      if (wantsInPlaceSignIn(err) && await reauth.ask()) {
        err.config._reauthTried = true;
        return api.request(err.config);
      }
      sessionClear();
      window.location.href = '/login';
    }
    return Promise.reject(err);
  }
);

export default api;
