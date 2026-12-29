"""Packs extension/ into code-flow.vsix: a zip with two small description files. Needs Python 3 and nothing else."""
import json
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

here = Path(__file__).resolve().parent
source = here / 'extension'
package = json.loads((source / 'package.json').read_text(encoding='utf-8'))
files = sorted(path for path in source.rglob('*') if path.is_file())
kinds = {'json': 'application/json', 'js': 'application/javascript', 'css': 'text/css', 'php': 'text/plain', 'md': 'text/markdown', 'vsixmanifest': 'text/xml'}

unknown = {path.suffix for path in files} - {f'.{kind}' for kind in kinds} - {''}
if unknown:
    raise SystemExit(f'pack.py does not know these file types: {unknown}')

manifest = f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="en-US" Id={quoteattr(package['name'])} Version={quoteattr(package['version'])} Publisher={quoteattr(package['publisher'])}/>
<DisplayName>{escape(package['displayName'])}</DisplayName>
<Description xml:space="preserve">{escape(package['description'])}</Description>
<Properties>
<Property Id="Microsoft.VisualStudio.Code.Engine" Value={quoteattr(package['engines']['vscode'])}/>
<Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value={quoteattr(','.join(package['extensionDependencies']))}/>
</Properties>
</Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
<Dependencies/>
<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets>
</PackageManifest>'''
types = ''.join(f'<Default Extension=".{kind}" ContentType="{content}"/>' for kind, content in kinds.items())
licence = '<Override PartName="/extension/lib/php-parser/LICENSE" ContentType="text/plain"/><Override PartName="/extension/LICENSE" ContentType="text/plain"/>'

target = here / 'code-flow.vsix'
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    archive.writestr('extension.vsixmanifest', manifest)
    archive.writestr('[Content_Types].xml', f'<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">{types}{licence}</Types>')
    for path in files:
        archive.write(path, 'extension/' + path.relative_to(source).as_posix())
    archive.write(here / 'LICENSE', 'extension/LICENSE')

print(f'{target.name}: {len(files) + 1} files, {target.stat().st_size // 1024} KB')
