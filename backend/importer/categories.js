// Category taxonomy (extends the site's existing six categories without renaming them) and the
// rule-based classifier used by the importer. Admins can add their own rules in the import settings.

const TAXONOMY = [
  { slug: 'laptops', name: 'Laptops', icon: '💻', subs: ['Laptops', 'Business Laptops', 'Gaming Laptops', '2-in-1 Laptops'] },
  { slug: 'desktops', name: 'Desktops', icon: '🖥️', subs: ['Desktop Computers', 'Mini PCs', 'All-in-One Computers', 'Workstations'] },
  { slug: 'monitors', name: 'Monitors & Displays', icon: '🖵', subs: ['Monitors', 'Gaming Monitors', 'Interactive Flat Panels', 'Digital Signage', 'Projectors'] },
  { slug: 'printers', name: 'Printers & Scanners', icon: '🖨️', subs: ['Printers', 'Label & Receipt Printers', 'Scanners', 'Toners & Cartridges', 'Ribbons'] },
  { slug: 'accessories', name: 'Computer Accessories', icon: '🖱️', subs: ['Mice', 'Keyboards', 'Keyboard & Mouse Combos', 'Headsets & Audio', 'Webcams', 'Bags & Cases', 'Docks & Adapters', 'Gaming Accessories', 'Other Accessories'] },
  { slug: 'cctv', name: 'CCTV', icon: '📷', subs: ['CCTV Cameras', 'IP Cameras', 'WiFi Cameras', 'DVR & NVR', 'Surveillance Hard Drives', 'CCTV Accessories'] },
  { slug: 'security', name: 'Security & Access Control', icon: '🔐', subs: ['Access Control Systems', 'Time Attendance', 'Intrusion Alarms', 'Video Door Phones', 'Metal Detectors', 'Smart Home Devices'] },
  { slug: 'networking', name: 'Networking', icon: '🌐', subs: ['Routers', 'Switches', 'Wireless Access Points', 'Network Cables & Accessories', 'Network Adapters'] },
  { slug: 'power', name: 'UPS & Power Solutions', icon: '🔋', subs: ['UPS', 'Batteries', 'Power Supplies'] },
  { slug: 'storage', name: 'Storage & Memory', icon: '💾', subs: ['SSD & HDD', 'NAS Storage', 'RAM', 'Memory Cards & Flash Drives'] },
  { slug: 'servers', name: 'Servers', icon: '🗄️', subs: ['Servers'] },
  { slug: 'software', name: 'Software & Licenses', icon: '🧾', subs: ['Software & Licenses'] },
];

const NOUN = {
  'Laptops': 'Laptop', 'Business Laptops': 'Laptop', 'Gaming Laptops': 'Gaming Laptop', '2-in-1 Laptops': '2-in-1 Laptop',
  'Desktop Computers': 'Desktop', 'Mini PCs': 'Mini PC', 'All-in-One Computers': 'All-in-One PC', 'Workstations': 'Workstation',
  'Monitors': 'Monitor', 'Gaming Monitors': 'Gaming Monitor', 'Interactive Flat Panels': 'Interactive Flat Panel', 'Digital Signage': 'Digital Signage Display', 'Projectors': 'Projector',
  'Printers': 'Printer', 'Label & Receipt Printers': 'Printer', 'Scanners': 'Scanner', 'Toners & Cartridges': 'Toner Cartridge', 'Ribbons': 'Ribbon',
  'Mice': 'Mouse', 'Keyboards': 'Keyboard', 'Keyboard & Mouse Combos': 'Keyboard & Mouse Combo', 'Headsets & Audio': 'Audio Device', 'Webcams': 'Webcam', 'Bags & Cases': 'Bag',
  'Docks & Adapters': 'Adapter', 'Gaming Accessories': 'Gaming Accessory', 'Other Accessories': 'Accessory',
  'CCTV Cameras': 'Camera', 'IP Cameras': 'IP Camera', 'WiFi Cameras': 'Wi-Fi Camera', 'DVR & NVR': 'Recorder', 'Surveillance Hard Drives': 'Surveillance Hard Drive', 'CCTV Accessories': 'CCTV Accessory',
  'Access Control Systems': 'Access Control Device', 'Time Attendance': 'Time Attendance Terminal', 'Intrusion Alarms': 'Alarm Device', 'Video Door Phones': 'Video Door Phone', 'Metal Detectors': 'Metal Detector', 'Smart Home Devices': 'Smart Home Device',
  'Routers': 'Router', 'Switches': 'Switch', 'Wireless Access Points': 'Access Point', 'Network Cables & Accessories': 'Networking Accessory', 'Network Adapters': 'Network Adapter',
  'UPS': 'UPS', 'Batteries': 'Battery', 'Power Supplies': 'Power Supply',
  'SSD & HDD': 'Drive', 'NAS Storage': 'NAS', 'RAM': 'Memory Module', 'Memory Cards & Flash Drives': 'Memory Card',
  'Servers': 'Server', 'Software & Licenses': 'Software License',
};

// [regex over the product's own text, slug, subcategory]  — first match wins. Order matters.
const TEXT_RULES = [
  [/\bmetal detector/, 'security', 'Metal Detectors'],
  [/\b(interactive (flat )?panel|ifpd|smart board)\b/, 'monitors', 'Interactive Flat Panels'],
  [/\bdigital signage\b/, 'monitors', 'Digital Signage'],
  [/\bprojector\b/, 'monitors', 'Projectors'],
  [/\b(toner|cartridge|drum unit|ink bottle)\b/, 'printers', 'Toners & Cartridges'],
  [/\bribbon\b/, 'printers', 'Ribbons'],
  [/\b(receipt|label|barcode|thermal)\b.*\bprinter|\bprinter\b.*\b(receipt|label|thermal)\b/, 'printers', 'Label & Receipt Printers'],
  [/\bscanner\b/, 'printers', 'Scanners'],
  [/\b(printer|mfp|laserjet|ecotank|ink ?tank|dot matrix|multifunction)\b/, 'printers', 'Printers'],
  [/\b(ups|uninterruptible)\b/, 'power', 'UPS'],
  [/\bbattery\b.*\b\d+\s?ah\b|\b12v[- ]?\d+ah\b/, 'power', 'Batteries'],
  [/\b(nvr|dvr|xvr|network video recorder|digital video recorder)\b/, 'cctv', 'DVR & NVR'],
  [/\b(surveillance (hdd|hard)|purple|skyhawk)\b/, 'cctv', 'Surveillance Hard Drives'],
  [/\b(time attend|attendance)\b/, 'security', 'Time Attendance'],
  [/\b(video door|door ?phone|intercom|vdp|door station|indoor station|villa door)\b/, 'security', 'Video Door Phones'],
  [/\b(access control|fingerprint|face recognition|facial recognition|card reader|magnetic lock|exit button|turnstile|door lock|electric lock|smart lock)\b/, 'security', 'Access Control Systems'],
  [/\b(alarm|intrusion|pir|keyfob|key fob|siren|panic|door contact|magnetic contact|smoke detector|glass break|ax pro)\b/, 'security', 'Intrusion Alarms'],
  [/\b(smart (plug|bulb|switch|home)|bulb\b.*\bsocket)\b/, 'security', 'Smart Home Devices'],
  [/\b(wi-?fi|wireless|4g|lte|battery|solar)\b.*\b(camera|cam)\b|\b(camera|cam)\b.*\b(wi-?fi|wireless|4g)\b|\b(ranger|cruiser|bullet 2e|cue 2e|bulb cam|cell (go|pt)|looc)\b/, 'cctv', 'WiFi Cameras'],
  [/\b(ip camera|network camera|ipc\b|poe camera|nvr camera)\b/, 'cctv', 'IP Cameras'],
  [/\b(camera|bullet|dome|turret|ptz|speed dome|hdcvi|turbo hd|tvi|ahd|eyeball)\b/, 'cctv', 'CCTV Cameras'],
  [/\b(gaming)\b.*\b(laptop|notebook)\b|\blegion (pro )?\d|\bloq\b/, 'laptops', 'Gaming Laptops'],
  [/\b(2-in-1|x360|flip|yoga 7 2-in-1)\b/, 'laptops', '2-in-1 Laptops'],
  [/\b(laptop|notebook|thinkpad|ideapad|thinkbook|yoga slim|yoga \d|vivobook|zenbook|inspiron|latitude|vostro|probook|elitebook|pavilion|v1[45] g\d|dell pro 1[46])\b/, 'laptops', 'Laptops'],
  [/\b(all[- ]in[- ]one|\baio\b)/, 'desktops', 'All-in-One Computers'],
  [/\b(mini pc|tiny|nuc|neo 50q|tc neo 50q)\b/, 'desktops', 'Mini PCs'],
  [/\b(desktop|tower|thinkcentre|ideacentre|optiplex|neo 50[st]|workstation)\b/, 'desktops', 'Desktop Computers'],
  [/\bgaming monitor\b|\b(legion|r2[57]|r32)\b.*\bmonitor\b/, 'monitors', 'Gaming Monitors'],
  [/\b(monitor|thinkvision|display)\b/, 'monitors', 'Monitors'],
  [/\b(keyboard\b.*\bmouse|mouse\b.*\bkeyboard|combo|desktop set)\b/, 'accessories', 'Keyboard & Mouse Combos'],
  [/\b(mouse|mice)\b/, 'accessories', 'Mice'],
  [/\bkeyboard\b/, 'accessories', 'Keyboards'],
  [/\b(headset|headphone|earbuds?|earphones?|true wireless|tws|wireless stereo|speaker|soundbar|microphone)\b/, 'accessories', 'Headsets & Audio'],
  [/\b(webcam|web cam|conference cam)\b/, 'accessories', 'Webcams'],
  [/\b(backpack|bag|sleeve|carry case|topload|case_bo|bp)\b/, 'accessories', 'Bags & Cases'],
  [/\b(dock|docking|usb-c hub|travel hub|adapter|charger|power bank)\b/, 'accessories', 'Docks & Adapters'],
  [/\b(router|load balanc|modem|mobile wi-?fi|pocket router|mesh)\b/, 'networking', 'Routers'],
  [/\b(uplink ports?|poe switch|network switch|ethernet switch|gigabit switch|desktop switch|switch hub|managed|unmanaged|\d+[- ]?ports?\b.*\bswitch|switch\b.*\b\d+[- ]?ports?)\b/, 'networking', 'Switches'],
  [/\b(access point|\bcpe\d*|range extender|wifi extender|wireless bridge|eap\d+)\b/, 'networking', 'Wireless Access Points'],
  [/\b(sfp|transceiver|media converter|poe injector|poe splitter|poe extender)\b/, 'networking', 'Network Cables & Accessories'],
  [/\b(usb (wi-?fi|wireless|lan)|network adapter|wi-?fi adapter|bluetooth adapter|nic|pcie adapter|archer t\d\w*)\b/, 'networking', 'Network Adapters'],
  [/\b(cable|patch|keystone|face ?plate|rj45|rj11|connector|cat ?5e?|cat ?6a?|fiber|fibre|rack|cabinet|pdu|cable management|cable box|crimp)\b/, 'networking', 'Network Cables & Accessories'],
  [/\b(sd card|micro ?sd|memory card|flash drive|pen ?drive|usb drive)\b/, 'storage', 'Memory Cards & Flash Drives'],
  [/\b(nas)\b/, 'storage', 'NAS Storage'],
  [/\b(ssd|hdd|hard (disk|drive)|nvme)\b/, 'storage', 'SSD & HDD'],
  [/\b(ddr[345]|sodimm|ram module|memory module)\b/, 'storage', 'RAM'],
  [/\bserver\b/, 'servers', 'Servers'],
  [/\b(software licen[cs]e|licen[cs]e key|\d+[- ]?(user|device|pc)s? licen[cs]e|antivirus|internet security|office (365|20\d\d|home|professional)|microsoft 365|windows 1[01] (pro|home))\b/, 'software', 'Software & Licenses'],
  [/\b(power supply|psu|adaptor 12v|smps)\b/, 'power', 'Power Supplies'],
  [/\b(bnc|balun|junction box|bracket|camera mount|video balun)\b/, 'cctv', 'CCTV Accessories'],
];

// Computer product families: their spec lines mention cameras, fingerprint readers, displays etc.,
// so a family name anywhere in the product's text beats the generic word rules.
const FAMILY_RULES = TEXT_RULES.filter(r => r[1] === 'laptops' || ['All-in-One Computers', 'Mini PCs'].includes(r[2]))
  .concat([[/\b(thinkcentre|ideacentre|optiplex|neo 50[st]|pro tower|tower essential|vostro desktop)\b/, 'desktops', 'Desktop Computers'], [/\bthinkvision\b/, 'monitors', 'Monitors']]);

// Brand-scoped model patterns (checked first)
const BRAND_MODEL_RULES = [
  [/^pantum$/i, /^(TL|DL|PC|CTL|CDL|TO|DO|PA|PB|NT)[-‐]?[A-Z]?\d/i, 'printers', 'Toners & Cartridges'],
  [/^pantum$/i, /^(B?P|B?M|C[PM]|BM)\d{3,4}/i, 'printers', 'Printers'],
  [/^epson$/i, /^(LQ|LX|FX|DFX|PLQ)-?\d/i, 'printers', 'Printers'],
  [/^a4tech$/i, /^(KK|KR|KB|FK|FBK|FX)-?\d/i, 'accessories', 'Keyboards'],
  [/^a4tech$/i, /^(OP|OK|G\d|FG\d{2}[A-Z]?$|FB\d{2}[A-Z]?$|FM|N-|X\d|XL)-?/i, 'accessories', 'Mice'],
  [/^tp-link$/i, /^(UH|UE|UB)\d{3}/i, 'accessories', 'Docks & Adapters'],
  [/^tp-link$/i, /^(SM\d{3}|TL-SM|MC\d{3})/i, 'networking', 'Network Cables & Accessories'],
  [/^tp-link$/i, /^TL-POE/i, 'networking', 'Network Cables & Accessories'],
  [/^epson$/i, /^(L|M|WF|ET)-?\d{3,5}/i, 'printers', 'Printers'],
  [/^epson$/i, /^(TM)-?/i, 'printers', 'Label & Receipt Printers'],
  [/^epson$/i, /^(S0|C13|T\d{2,3})/i, 'printers', 'Toners & Cartridges'],
];

// Model-number patterns (exact families) that are more reliable than words.
const MODEL_RULES = [
  [/^DS-2CE/i, 'cctv', 'CCTV Cameras'], [/^DS-2C[DV]|^DS-2DE|^DS-2DF|^DS-2XS|^DS-2SE|^DS-2TD/i, 'cctv', 'IP Cameras'],
  [/^(DS|IDS|iDS)-(7|8|9|E0|96)\d{2}/i, 'cctv', 'DVR & NVR'], [/^DHI?-(NVR|XVR)|^(NVR|XVR)\d/i, 'cctv', 'DVR & NVR'],
  [/^DH-HAC/i, 'cctv', 'CCTV Cameras'], [/^DH-(IPC|SD|PTZ)|^DHI-IPC/i, 'cctv', 'IP Cameras'], [/^DH-PFM9/i, 'networking', 'Network Cables & Accessories'],
  [/^DS-K1T|^DS-K1A|^DS-K1F/i, 'security', 'Access Control Systems'], [/^DS-K(AS|2|4|5|7|1[0-2])/i, 'security', 'Access Control Systems'],
  [/^DS-K(IS|H|V|D|B)/i, 'security', 'Video Door Phones'], [/^DS-P(WA|K|D|T|S|M|DP|WR)/i, 'security', 'Intrusion Alarms'],
  [/^DS-D5B/i, 'monitors', 'Interactive Flat Panels'], [/^DS-D6\d|^DS-D60/i, 'monitors', 'Digital Signage'], [/^DS-D50/i, 'monitors', 'Monitors'],
  [/^DS-1L|^DS-1W/i, 'networking', 'Network Cables & Accessories'], [/^DS-3E/i, 'networking', 'Switches'],
  [/^IPC-/i, 'cctv', 'IP Cameras'], [/^DH-[HF]\d/i, 'cctv', 'WiFi Cameras'], [/^DS-2CF|^DS-2XS/i, 'cctv', 'WiFi Cameras'], [/^EA\d{3}/i, 'power', 'UPS'], [/^ST\d{3}|^ST1\d{2}G/i, 'networking', 'Switches'],
  [/^TL-(SG|SF|SL)/i, 'networking', 'Switches'], [/^TL-(WR|MR|R4|ER)|^TD-W|^ER\d{3}|^R4\d0/i, 'networking', 'Routers'], [/^EAP\d|^CPE\d|^TL-WA/i, 'networking', 'Wireless Access Points'],
];

function findCat(slug) { return TAXONOMY.find(c => c.slug === slug); }

/**
 * Classify a product.
 * @param ctx { model, partNumber, name, description, section, sheet, category, series, fileName, specsText, brand }
 * @param customRules [{ pattern, cat, sub }]
 * @returns { cat, subcategory, confidence: 'model'|'text'|'context'|'fallback', rule }
 */
function classify(ctx, customRules = []) {
  const own = [ctx.name, ctx.description, ctx.category, ctx.series, ctx.specsText].filter(Boolean).join(' ').toLowerCase();
  const context = [ctx.section, ctx.sheet, ctx.fileName].filter(Boolean).join(' ').toLowerCase();
  for (const r of customRules || []) {
    try { if (r.pattern && new RegExp(r.pattern, 'i').test(`${ctx.model || ''} ${own} ${context}`) && findCat(r.cat)) return { cat: r.cat, subcategory: r.sub || findCat(r.cat).subs[0], confidence: 'custom', rule: r.pattern }; } catch (e) { /* invalid admin regex: ignore */ }
  }
  const id = String(ctx.model || ctx.partNumber || '');
  for (const [brandRe, re, cat, sub] of BRAND_MODEL_RULES) if (brandRe.test(ctx.brand || '') && re.test(id)) return { cat, subcategory: sub, confidence: 'model', rule: re.source };
  for (const [re, cat, sub] of MODEL_RULES) if (re.test(id)) {
    // a model rule can be refined by explicit words (e.g. a Wi-Fi IPC)
    if (cat === 'cctv' && sub === 'IP Cameras' && /\b(wi-?fi|wireless|4g)\b/.test(own)) return { cat, subcategory: 'WiFi Cameras', confidence: 'model', rule: re.source };
    return { cat, subcategory: sub, confidence: 'model', rule: re.source };
  }
  if (/lenovo/i.test(ctx.brand || '') && /^[A-Z]\d{2}[a-z]?-\d{1,2}[a-z]*$/i.test(id)) return { cat: 'monitors', subcategory: /^G\d/i.test(id) ? 'Gaming Monitors' : 'Monitors', confidence: 'model', rule: 'lenovo-monitor' };
  const strong = [ctx.name, ctx.category, ctx.series].filter(Boolean).join(' ').toLowerCase();
  for (const [re, cat, sub] of TEXT_RULES) if (strong && re.test(strong)) return { cat, subcategory: sub, confidence: 'text', rule: re.source };
  for (const [re, cat, sub] of FAMILY_RULES) if (re.test(own)) return { cat, subcategory: sub, confidence: 'text', rule: re.source };
  // a computer described only by its specs (CPU + memory): use the file/section context to tell laptops from desktops
  if (/\b(intel|core ?(ultra|i[3579])|ryzen|celeron|n[12]00)\b/.test(own) && /\b\d+\s?gb\b/.test(own) && !/\b(camera|nvr|dvr|router|switch|access control)\b/.test(strong)) {
    for (const [re, cat, sub] of FAMILY_RULES.concat(TEXT_RULES.filter(r => r[1] === 'desktops'))) if (re.test(context)) return { cat, subcategory: sub, confidence: 'context', rule: re.source };
  }
  for (const [re, cat, sub] of TEXT_RULES) if (re.test(own)) return { cat, subcategory: sub, confidence: 'text', rule: re.source };
  for (const [re, cat, sub] of TEXT_RULES) if (re.test(context)) return { cat, subcategory: sub, confidence: 'context', rule: re.source };
  return { cat: 'accessories', subcategory: 'Other Accessories', confidence: 'fallback', rule: null };
}

module.exports = { TAXONOMY, NOUN, classify, findCat };
