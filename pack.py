"""Packs extension/ into code-clarimap.vsix: a zip with two small description files. Needs Python 3 and nothing else."""
import json
import re
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

here = Path(__file__).resolve().parent
source = here / 'extension'
package = json.loads((source / 'package.json').read_text(encoding='utf-8'))
files = sorted(path for path in source.rglob('*') if path.is_file())
kinds = {'json': 'application/json', 'js': 'application/javascript', 'css': 'text/css', 'php': 'text/plain', 'md': 'text/markdown', 'txt': 'text/plain', 'svg': 'image/svg+xml', 'png': 'image/png', 'vsixmanifest': 'text/xml'}

unknown = {path.suffix for path in files} - {f'.{kind}' for kind in kinds} - {''}
if unknown:
    raise SystemExit(f'pack.py does not know these file types: {unknown}')

manifest = f'''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata>
<Identity Language="en-US" Id={quoteattr(package['name'])} Version={quoteattr(package['version'])} Publisher={quoteattr(package['publisher'])}/>
<DisplayName>{escape(package['displayName'])}</DisplayName>
<Description xml:space="preserve">{escape(package['description'])}</Description>
<Tags>{escape(','.join(package['keywords']))}</Tags>
<Categories>{escape(','.join(package['categories']))}</Categories>
<GalleryFlags>Public</GalleryFlags>
<Properties>
<Property Id="Microsoft.VisualStudio.Code.Engine" Value={quoteattr(package['engines']['vscode'])}/>
<Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value={quoteattr(','.join(package['extensionDependencies']))}/>
<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/>
<Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true"/>
<Property Id="Microsoft.VisualStudio.Services.Links.Source" Value={quoteattr(package['repository']['url'])}/>
<Property Id="Microsoft.VisualStudio.Services.Links.Getstarted" Value={quoteattr(package['repository']['url'])}/>
<Property Id="Microsoft.VisualStudio.Services.Links.GitHub" Value={quoteattr(package['repository']['url'])}/>
<Property Id="Microsoft.VisualStudio.Services.Links.Support" Value={quoteattr(package['bugs']['url'])}/>
<Property Id="Microsoft.VisualStudio.Services.Links.Learn" Value={quoteattr(package['homepage'])}/>
<Property Id="Microsoft.VisualStudio.Services.Branding.Color" Value={quoteattr(package['galleryBanner']['color'])}/>
<Property Id="Microsoft.VisualStudio.Services.Branding.Theme" Value={quoteattr(package['galleryBanner']['theme'])}/>
<Property Id="Microsoft.VisualStudio.Services.GitHubFlavoredMarkdown" Value="true"/>
<Property Id="Microsoft.VisualStudio.Services.Content.Pricing" Value="Free"/>
</Properties>
<License>extension/LICENSE.txt</License>
<Icon>extension/{package['icon']}</Icon>
</Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
<Dependencies/>
<Assets>
<Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/CHANGELOG.md" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/{package['icon']}" Addressable="true"/>
</Assets>
</PackageManifest>'''
types = ''.join(f'<Default Extension=".{kind}" ContentType="{content}"/>' for kind, content in kinds.items())
licence = '<Override PartName="/extension/lib/php-parser/LICENSE" ContentType="text/plain"/>'

# The Extensions page of VS Code shows the README, but cannot find pictures and files by a short path.
home = package['repository']['url'].removesuffix('.git')
readme = (here / 'README.md').read_text(encoding='utf-8')
readme = re.sub(r'\]\((docs/[^)]+)\)', rf"]({home.replace('github.com', 'raw.githubusercontent.com')}/main/\1)", readme)
readme = re.sub(r'\]\(((?:design/|LICENSE)[^)]*)\)', rf']({home}/blob/main/\1)', readme)

target = here / 'code-clarimap.vsix'
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    archive.writestr('extension.vsixmanifest', manifest)
    archive.writestr('[Content_Types].xml', f'<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">{types}{licence}</Types>')
    for path in files:
        archive.write(path, 'extension/' + path.relative_to(source).as_posix())
    archive.write(here / 'LICENSE', 'extension/LICENSE.txt')
    archive.writestr('extension/README.md', readme)
    archive.write(here / 'CHANGELOG.md', 'extension/CHANGELOG.md')

print(f'{target.name}: {len(files) + 3} files, {target.stat().st_size // 1024} KB')
