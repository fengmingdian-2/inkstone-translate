from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess,hashlib,base64,os,re,html
src=Path(__file__).resolve().parent
dest=src.parent/'发布文件'
dest.mkdir(exist_ok=True)
def read(f):return f.read_text(encoding='utf8')
def checked(value,old,new):
    if value.count(old)!=1:raise ValueError(old)
    return value.replace(old,new)
def shared():return read(src/'api.js')
def bridge():return read(src/'Inkstone.cs')
def single(exe):
    h=read(src/'start.html').replace('@@LICENSE@@',html.escape(read(src.parent/'LICENSE')))
    for key,value in dict(NAME='砚台译稿 · 0.1.0-beta.1',FILE='Inkstone-Bridge.exe',BYTES=str(len(exe)),SIZE='%.1f KB'%(len(exe)/1000),HASH=hashlib.sha256(exe).hexdigest(),
        INTRO='实时查看翻译进度、缓存用量和后台监控。出稿后等你复核，可继续对话、画框和修改。无需另装 Python 或 Node。',
        CLEAN='可先保存到本机或导出工作稿。点“显示本地缓存文件”查看。全文 HTML 可用 Edge 打印为 PDF。',
        PRIVACY='解析和 Markdown 回填在本机进行。提取术语或调用模型翻译须另行确认，会把选定内容发给你填写的服务，可能产生费用。',
        NOTES='建议 Windows 11 x64、Edge、.NET Framework 4.8 和英文 OCR。页面在内存中处理，长篇彩色文档可能耗用较多内存。输出使用原页底图加译文，不可用于脱敏。').items():
        h=h.replace('@@'+key+'@@',value)
    assert len(exe)%4==0
    h=h.replace('@@DATA@@',base64.b85encode(exe).decode('ascii').replace('<','.'))
    assert not re.search('@@[A-Z_]+@@',h)
    return h.encode()
def build():
    base=Path(os.environ['SystemRoot'])
    framework=base/'Microsoft.NET/Framework64/v4.0.30319'
    refs=[framework/i for i in ('System.Runtime.dll','System.Runtime.WindowsRuntime.dll','System.Web.Extensions.dll')]
    refs += [base/'System32/WinMetadata'/('Windows.'+i+'.winmd') for i in ('Data','Foundation','Globalization','Graphics','Media','Storage')]
    modules=[read(src/'markdown.js'),read(src/'print.js'),read(src/'chat.js'),shared(),read(src/'app.js'),read(src/'jobs.js'),read(src/'usage.js'),read(src/'monitor.js'),read(src/'review.js'),read(src/'canvas.js'),read(src/'model.js'),read(src/'editing.js')]
    script='\n'.join(modules).replace('</script>',r'<\/script>')
    with TemporaryDirectory(dir=src) as folder:
        tmp=Path(folder)
        program=tmp/'Inkstone-Bridge.exe'
        code=tmp/'Document.cs';code.write_bytes(bridge().encode())
        page=tmp/'work.html'
        page.write_bytes(checked(read(src/'workbench.html'),'/*MODULES*/',script).encode())
        subprocess.run([str(framework/'csc.exe'),'/nologo','/utf8output','/codepage:65001','/platform:x64','/optimize+','/out:'+str(program),'/resource:'+str(page)+',AT.lite',*['/r:'+str(i) for i in refs],str(code)],check=True)
        exe=program.read_bytes()
        data=single(exe)
        file=tmp/'Inkstone-Translate.html'
        file.write_bytes(data)
        print('Bridge',len(exe),hashlib.sha256(exe).hexdigest())
        print('HTML',len(data),hashlib.sha256(data).hexdigest())
        if '--check' in __import__('sys').argv:
            subprocess.run(['node',str(src.parent/'测试/integration.mjs'),str(program),str(file)],check=True)
        file.replace(dest/file.name)
if __name__=='__main__':build()
