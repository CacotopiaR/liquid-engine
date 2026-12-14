"""Inspect APK contents without installing or modifying the APK.
Usage: python scripts/verify-apk-content.py path/to/new.apk
Manifest version and signature must additionally be checked with aapt/apksigner.
"""
import hashlib
import json
import sys
import zipfile
from pathlib import Path


def inspect(path: Path) -> dict:
    with zipfile.ZipFile(path) as apk:
        corrupt_entry = apk.testzip()
        names = apk.namelist()
        bundles = [n for n in names if n.endswith('index.android.bundle')]
        dex_names = [n for n in names if n.endswith('.dex')]
        bundle = b''.join(apk.read(n) for n in bundles)
        # DEX string tables contain descriptors, including module package paths.
        dex = b''.join(apk.read(n) for n in dex_names)
        def has_js_text(text: str) -> bool:
            # Plain JS bundles emit UTF-8 or JS \\uXXXX escapes; Hermes HBC stores non-ASCII strings as UTF-16LE.
            return (
                text.encode('utf-8') in bundle
                or text.encode('unicode_escape') in bundle
                or text.encode('utf-16le') in bundle
            )

        is_hermes_bytecode = bundle.startswith(b'\xc6\x1f\xbc\x03\xc1\x03\x19\x1f')

        checks = {
            'zip_integrity': corrupt_entry is None,
            'single_android_bundle': len(bundles) == 1,
            'native_dex_present': len(dex_names) > 0,
            'transfer_format_in_bundle': b'liquid-engine.transfer' in bundle,
            'share_button_in_bundle': has_js_text('分享我的库'),
            'import_button_in_bundle': has_js_text('导入别人的库'),
            'sharing_native_classes': b'expo/modules/sharing/' in dex,
            'document_picker_native_classes': b'expo/modules/documentpicker/' in dex,
            'file_system_native_classes': b'expo/modules/filesystem/' in dex,
            'image_picker_native_classes': b'expo/modules/imagepicker/' in dex,
            'bottle_scan_in_bundle': has_js_text('拍照识酒') and b'liquid.ai-config.v1' in bundle,
            'no_modal_test_entry': b'__harness=modal' not in bundle and b'__ModalHarness' not in bundle,
        }
        return {
            'apk': str(path.resolve()),
            'size_bytes': path.stat().st_size,
            'sha256': hashlib.file_digest(path.open('rb'), 'sha256').hexdigest(),
            'bundle_entries': bundles,
            'is_hermes_bytecode': is_hermes_bytecode,
            'dex_entries': dex_names,
            'checks': checks,
            'content_gate_passed': all(checks.values()),
            'scope': 'Static content only; not signature, manifest version, device launch or native runtime verification.',
        }


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python scripts/verify-apk-content.py path/to/new.apk')
    result = inspect(Path(sys.argv[1]))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    raise SystemExit(0 if result['content_gate_passed'] else 1)
