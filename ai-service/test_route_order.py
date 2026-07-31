import sys
sys.path.append("/home/mjoteam/app/deploy/cs-ai-sukumba/ai-service")
from sukumba_core.order_flow import route_order_flow, OrderFlowContext
from ai_service_v2 import order_flow_deps

raw_text = """
Nama: gondromg
Alamat lengkap (nama jalan, No. rumah, patokan): jalan perwira nomor 255
RT/RW: 02/08
Kelurahan: benua melayu darat
Kecamatan: pontianak selatan
Kabupaten/Kota: pontianak
Provinsi: kalimantan barat
Usia: 35 tahun
Keluhan/sakit yang dirasakan: pegal linu
Paket (1 box/2 box): 2 box
No. Hp: 085113622286

TF/COD: COD
"""

context = OrderFlowContext(
    raw_content=raw_text,
    profile={"active_flow": "consultation", "pending_slot": "none"},
    existing_summary="",
    settings={}
)

deps = order_flow_deps()
result = route_order_flow(context, deps)
print("Result:", result)
