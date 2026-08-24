"""Regex and keyword groups used by the chat router."""

MALE_HEALTH_PATTERNS = [
    r'\bburung\b', r'\bmr\.?\s*p\b', r'\balat\s+vital\b', r'\bkejantanan\b',
    r'\bkekuatan\s+pria\b', r'\btenaga\s+pria\b', r'\bperforma\s+pria\b',
    r'\bereksi\b', r'\bkurang\s+keras\b', r'\btidak\s+keras\b', r'\bgak\s+keras\b',
    r'\bloyo\b', r'\bletoy\b', r'\blemes\b', r'\bstamina\s+(pria|ranjang|hubungan)\b',
    r'\bvitalitas\b', r'\bgairah\b', r'\blibido\b', r'\bcepat\s+keluar\b',
    r'\bcepet\s+keluar\b', r'\bejakulasi\b', r'\btahan\s+lama\b',
    r'\bhubungan\s+(suami\s+istri|intim)\b', r'\branjang\b',
    r'\bgreng\b', r'\bjoss\b', r'\bjos\b', r'\bperkasa\b',
    r'\bkurang\s+greng\b', r'\bkurang\s+joss\b', r'\bkurang\s+jos\b',
    r'\bkurang\s+mantap\b', r'\bkurang\s+perkasa\b', r'\bnggak\s+greng\b',
    r'\bgak\s+greng\b', r'\bga\s+greng\b', r'\bhubungan\s+badan\b', r'\bkurang\s+lama\b',
    r'\bfit\s+lagi\b', r'\bkembali\s+fit\b',
]

GENERAL_HEALTH_PATTERNS = [
    r'\bmual\b', r'\bpusing\b', r'\bsakit\s+kepala\b', r'\bbegadang\b',
    r'\bkurang\s+tidur\b', r'\bsusah\s+tidur\b', r'\btensi\b',
    r'\bhipertensi\b', r'\bdarah\s+tinggi\b', r'\blelah\b', r'\bcapek\b',
    r'\bdemam\b', r'\bmeriang\b', r'\bbatuk\b', r'\bpilek\b', r'\bflu\b',
    r'\bmaag\b', r'\bmagg\b', r'\basam\s+lambung\b', r'\basam\s+naik\b', r'\blambung\b', r'\bulu\s+hati\b', r'\bperut\b', r'\bkembung\b', r'\bbegah\b', r'\bsendawa\b', r'\bmulut\s+pahit\b', r'\benek\b', r'\beneg\b',
    r'\btelat\s+makan\b', r'\bbelum\s+makan\b', r'\bkopi\b', r'\bmakanan\s+asam\b', r'\bminuman\s+asam\b',
    r'\bsesak\b', r'\bmuntah\s+darah\b', r'\bbab\s+hitam\b', r'\bnyeri\s+dada\s+berat\b',
    r'\bdiare\b', r'\bmencret\b', r'\bsembelit\b', r'\bsusah\s+bab\b',
    r'\bgatal\b', r'\bruam\b', r'\bbiduran\b', r'\balergi\b',
    r'\bsusah\s+tidur\b', r'\binsomnia\b', r'\btidak\s+bisa\s+tidur\b',
    r'\bkurang\s+tenaga\b', r'\bstamina\s+(saya|aku)?\s*(turun|menurun|drop|kurang)\b', r'\bstamina\b.{0,20}\b(turun|menurun|drop|kurang)\b', r'\bpegal\b', r'\bpegel\b', r'\bpagel\b', r'\blinu\b', r'\bngilu\b', r'\bnyeri\b', r'\bsakit\b',
    r'\bkram\b', r'\bkeram\b', r'\bketarik\b', r'\btertarik\b', r'\bcekot(?:-cekot)?\b', r'\bcenut(?:-cenut)?\b',
    r'\bkaku\b', r'\bkemeng\b', r'\bencok\b', r'\bremuk\b', r'\bkesemutan\b', r'\bkebas\b', r'\bbengkak\b', r'\bsendi\b', r'\botot\b', r'\bkaki\b', r'\blutut\b',
    r'\bbetis\b', r'\bpaha\b', r'\bbadan\b', r'\bpinggang\b', r'\bpunggung\b',
    r'\bbahu\b', r'\btangan\b', r'\btelapak\s+kaki\b', r'\bsaraf\s+(?:ke)?jepit\b', r'\bsaraf\s+terjepit\b',
    r'\b(?:di\s*bagian|dibagian|bagian)\s+(?:kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak\s+kaki)\b',
    r'\b(?:terasa(?:nya)?|rasanya|sakitnya|nyerinya|pegalnya|linunya)\s+(?:di\s*)?(?:kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak\s+kaki|badan|pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|ketarik|tertarik|cekot(?:-cekot)?|cenut(?:-cenut)?)\b',
]

MALE_VITALITY_TERMS = [
    'burung', 'mr p', 'alat vital', 'kejantanan', 'kekuatan pria',
    'tenaga pria', 'performa pria', 'ereksi', 'kurang keras',
    'gak keras', 'tidak keras', 'loyo', 'letoy', 'vitalitas', 'gairah',
    'libido', 'cepat keluar', 'cepet keluar', 'ejakulasi', 'tahan lama',
    'ranjang', 'greng', 'joss', 'jos', 'perkasa'
]

SHORT_CONFIRM_WORDS = {'ya', 'iya', 'ok', 'oke', 'baik', 'siap', 'sip', 'boleh', 'lanjut'}
SHORT_REACTION_WORDS = {'oiya', 'oh ya', 'oh', 'ooh', 'serius', 'masa', 'bener', 'kok gitu', 'gimana', 'maksudnya', 'terus'}
CONSULT_QUESTION_IDS = {'ask_complaint', 'ask_age_duration', 'ask_pain_detail', 'ask_digestive_detail', 'ask_stamina_timing', 'ask_risk_factors', 'ask_lifestyle', 'ask_bp'}

CONSULTATION_PATTERNS = [
    r'\bkonsultasi\b', r'\bconsul\b', r'\bkonsul\b', r'\bkonsult\b', r'\bkosult\b', r'\bmau\s+tanya\b',
    r'\bboleh\s+tanya\b', r'\bmau\s+cerita\b', r'\bcurhat\b',
    r'\bada\s+keluhan\b', r'\bkeluhan\b',
]

ORDER_PATTERNS = [
    r'\bmau\s+(beli|pesan|pesen|order)\b', r'\bjadi\s+(beli|pesan|pesen|order)\b',
    r'\blangsung\s+(beli|pesan|pesen|order|checkout|co)\b',
    r'\bambil\s+\d+\s*(box|botol|pcs)?\b', r'\border\s+sekarang\b',
    r'\bcara\s+(beli|pesan|pesen|order|pemesanan)(?:nya)?\b',
    r'\b(beli|pesan|pesen|order|pemesanan)(?:nya)?\s+(gimana|bagaimana|gmn|gmna|caranya)\b',
]

RED_FLAG_PATTERNS = [
    r'nyeri\s+dada', r'sakit\s+dada', r'obat\s+jantung', r'nitrat', r'isosorbid',
    r'ereksi[^.?!]{0,40}(4|empat)\s+jam', r'jantung\s+koroner',
    r'stroke', r'pingsan', r'sesak\s+napas', r'nyeri\s+berat',
]
