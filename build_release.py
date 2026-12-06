#!/usr/bin/env python3
"""
build_release.py — genera las páginas del boletín de CorruptOS.

Uso: python3 build_release.py

Qué hace:
1. Crea site/ si no existe
2. Copia boletin/index.html a site/index.html (portada del boletín)
3. Copia boletin/index.html a site/boletin.html (página /boletin.html)
4. Valida que el formulario tenga action correcto y campos requeridos

Prueba: curl -sL https://corrupcionpolicial.com/ | grep -c 'action="https://churflix.tailfab51b.ts.net/subscribers"' ≥ 1
"""

import shutil
import sys
from pathlib import Path

REPO_DIR = Path(__file__).parent
SITE_DIR = REPO_DIR / "site"
BOLETIN_DIR = REPO_DIR / "boletin"

FORM_ACTION = 'https://churflix.tailfab51b.ts.net/subscribers'
REQUIRED_FIELDS = ["email", "language", "acceptance"]


def validate_form(html_path: Path) -> bool:
    """Comprueba que el formulario tenga action correcto y campos requeridos."""
    content = html_path.read_text(encoding="utf-8")

    # Verificar action del formulario
    if FORM_ACTION not in content:
        print(f"❌ Form action no encontrado en {html_path}", file=sys.stderr)
        return False

    # Verificar campos requeridos
    for field in REQUIRED_FIELDS:
        if f'name="{field}"' not in content and f'id="{field}"' not in content:
            print(f"❌ Campo '{field}' no encontrado en {html_path}", file=sys.stderr)
            return False

    return True


def main() -> int:
    # Crear site/ si no existe
    SITE_DIR.mkdir(exist_ok=True)

    # Copiar boletin/index.html a site/index.html
    src = BOLETIN_DIR / "index.html"
    if not src.exists():
        print(f"❌ {src} no existe", file=sys.stderr)
        return 1

    shutil.copy(src, SITE_DIR / "index.html")
    print(f"✅ {SITE_DIR / 'index.html'} generado")

    # Copiar boletin/index.html a site/boletin.html
    shutil.copy(src, SITE_DIR / "boletin.html")
    print(f"✅ {SITE_DIR / 'boletin.html'} generado")

    # Validar formulario
    if not validate_form(SITE_DIR / "index.html"):
        return 1

    print("✅ Formulario validado correctamente")
    return 0


if __name__ == "__main__":
    sys.exit(main())