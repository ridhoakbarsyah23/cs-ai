import requests
import json

payload = {
    "content": "Nama: gondromg\nAlamat lengkap (nama jalan, No. rumah, patokan): jalan perwira nomor 255\nRT/RW: 02/08\nKelurahan: benua melayu darat\nKecamatan: pontianak selatan\nKabupaten/Kota: pontianak\nProvinsi: kalimantan barat\nUsia: 35 tahun\nKeluhan/sakit yang dirasakan: pegal linu\nPaket (1 box/2 box): 2 box\nNo. Hp: 085113622286\nTF/COD: COD",
    "history": [],
    "profile": {},
    "knowledgeContext": ""
}

try:
    # We will import the app and use test_client
    import sys
    sys.path.append("/home/mjoteam/app/deploy/cs-ai-sukumba/ai-service")
    from app import app
    client = app.test_client()
    # auth header
    # wait, require_internal_auth checks what?
    response = client.post('/api/chat', json=payload)
    print(response.status_code)
    print(response.get_json())
except Exception as e:
    print("Error:", e)
