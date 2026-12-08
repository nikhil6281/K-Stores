/**
 * Central Configuration for Sri Sai (Anantapur, AP)
 * Single source of truth for store branding, location, PIN codes, landmarks, and contact details.
 * Usable in browser (window.APP_CONFIG) and Node.js (module.exports / globalThis).
 */
const APP_CONFIG = {
  storeName: "Sri Sai",
  storeNameTelugu: "శ్రీ సాయి",
  businessLegalName: "Sri Sai",
  tagline: "Fresh Groceries Delivered in Anantapur",
  taglineTelugu: "అనంతపురంలో తాజా కిరాణా సరుకుల డెలివరీ",
  city: "Anantapur",
  cityTelugu: "అనంతపురం",
  cityAlternateSpellings: ["Ananthapur", "Anantapuramu"],
  state: "Andhra Pradesh",
  stateTelugu: "ఆంధ్రప్రదేశ్",
  country: "India",
  defaultPin: "515001",
  pinCodes: ["515001", "515002", "515003", "515004", "515005"],
  landmarks: [
    "Tower Clock",
    "Subhash Road",
    "Saptagiri Circle",
    "Rudrampeta",
    "Kamalanagar",
    "Old Town"
  ],
  landmarksTelugu: [
    "టవర్ క్లాక్",
    "సుభాష్ రోడ్డు",
    "సప్తగిరి సర్కిల్",
    "రుద్రంపేట",
    "కమలానగర్",
    "ఓల్డ్ టౌన్"
  ],
  address: "Sri Sai • Old Town, Anantapur, Andhra Pradesh - 515001",
  addressTelugu: "శ్రీ సాయి • ఓల్డ్ టౌన్, అనంతపురం, ఆంధ్రప్రదేశ్ - 515001",
  phone: "7989792937",
  formattedPhone: "+91 79897 92937",
  whatsappNumber: "917989792937",
  supportEmail: "support@srisai.in",
  grievanceOfficer: {
    name: "Somala Pandu Ranga Naidu",
    email: "grievance@srisai.in",
    phone: "+91 79897 92937",
    address: "Sri Sai • Old Town, Anantapur, Andhra Pradesh - 515001"
  },
  hours: "7:00 AM - 9:00 PM IST",
  hoursTelugu: "ఉదయం 7:00 AM నుండి రాత్రి 9:00 PM IST",
  workerApi: "https://ra-store-api.chowdarynikhil095.workers.dev",
  currency: "INR",
  storeLat: 14.6819,
  storeLng: 77.6006,
  deliveryRadiusKm: 5,
  requireLocation: false,
  // reCAPTCHA Enterprise site key for Firebase App Check (leave empty until App Check is configured).
  appCheckSiteKey: "",
  fcmVapidKey: "BA8LXygemNcWjiGlSvjbVigw72mi4EgEdHYE-h-5UaPO8X4lL4AwSgr2Zk_mSrUEsbsRpCF_B7F-NfHP4kFaRYY"
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = APP_CONFIG;
}
if (typeof window !== 'undefined') {
  window.APP_CONFIG = APP_CONFIG;
}
if (typeof globalThis !== 'undefined') {
  globalThis.APP_CONFIG = APP_CONFIG;
}
