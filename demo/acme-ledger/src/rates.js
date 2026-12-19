const fetch = require('node-fetch');
const axios = require('axios');

/** Fetch an FX rate with node-fetch (legacy path). */
async function getRate(baseUrl, from, to) {
  const res = await fetch(`${baseUrl}/rate?from=${from}&to=${to}`);
  if (!res.ok) throw new Error(`rate service returned ${res.status}`);
  const body = await res.json();
  return body.rate;
}

/** Same thing with axios (newer path). */
async function getRateAxios(baseUrl, from, to) {
  const res = await axios.get(`${baseUrl}/rate`, { params: { from, to } });
  return res.data.rate;
}

module.exports = { getRate, getRateAxios };
