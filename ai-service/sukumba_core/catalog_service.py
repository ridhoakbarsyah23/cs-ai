"""Product catalog and FAQ fetch helpers."""

import re
import requests


def is_sukumba_product(product):
    text = ' '.join([
        str(product.get('name', '')),
        str(product.get('price', '')),
        str(product.get('speed', '')),
        ' '.join(product.get('features', []) if isinstance(product.get('features'), list) else []),
        str(product.get('description', '')),
        str(product.get('target', '')),
    ]).lower()
    if re.search(r'\b(mbps|wifi|fiber|internet|modem|instalasi|berlangganan|paket home)\b', text):
        return False
    return bool(re.search(r'\b(sukumba|susu|kuda|sumbawa|herbal|stamina|vitalitas)\b', text))


def get_product_info(products_api, faqs_api, internal_api_key='', logger=None):
    headers = {'X-Internal-Key': internal_api_key} if internal_api_key else {}
    try:
        products = requests.get(products_api, timeout=5, headers=headers).json()
        faqs = requests.get(faqs_api, timeout=5, headers=headers).json()
        products = [p for p in products if is_sukumba_product(p)]
        lines = ["PRODUK TERSEDIA:"]
        for product in products:
            lines.append(f"- {product['name']} | Harga: {product['price']}")
            features = ', '.join(product.get('features', []))
            if features:
                lines.append(f"  Manfaat: {features}")
        if faqs:
            lines.append("\nFAQ:")
            for faq in faqs:
                lines.append(f"- Q: {faq['question']}\n  A: {faq['answer']}")
        return '\n'.join(lines)
    except Exception as exc:
        if logger:
            logger.warning(f"Cannot fetch products: {exc}")
        return "Produk: SUKUMBA - Susu Kuda Sumbawa Premium | Harga: Rp 299.000"
