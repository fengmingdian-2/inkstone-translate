using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Windows.Data.Pdf;
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

// Local front end plus two narrow services. No request is stored on disk.
static class Inkstone
{
    const int MaximumPdf = 128 * 1024 * 1024;
    const int MaximumApi = 24 * 1024 * 1024;
    const int MaximumReply = 32 * 1024 * 1024;
    const int Resolution = 1600;
    // The UI sends the exact displayed endpoint on each request. Never fall back
    // to a particular vendor or forward the local routing header upstream.
    static bool TryEndpoint(string value, out Uri uri)
    {
        uri = null;
        if (String.IsNullOrEmpty(value) || value.Length > 1100 ||
            !Regex.IsMatch(value, @"^https?://(?:[A-Za-z0-9.-]+|\[::1\])(?::[0-9]+)?(?:/[A-Za-z0-9._~/-]*)?/(?:responses|chat/completions)$") ||
            Regex.IsMatch(value, @"/\.{1,2}(?:/|$)") ||
            !Uri.TryCreate(value, UriKind.Absolute, out uri) || uri.Port < 1 ||
            !String.IsNullOrEmpty(uri.UserInfo) || !String.IsNullOrEmpty(uri.Query) ||
            !String.IsNullOrEmpty(uri.Fragment) || uri.AbsoluteUri != value) return false;
        return uri.Scheme == Uri.UriSchemeHttps ||
            (uri.Scheme == Uri.UriSchemeHttp &&
             (uri.Host == "127.0.0.1" || uri.Host == "localhost" || uri.Host == "[::1]"));
    }
    const string Policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; " +
        "img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Regex HeaderName = new Regex("^[A-Za-z0-9-]+$");
    static readonly Regex SafeBearer = new Regex(@"^Bearer [!-~]{1,2048}$");
    static readonly SemaphoreSlim PageGate = new SemaphoreSlim(1, 1);
    static readonly SemaphoreSlim ConnectionGate = new SemaphoreSlim(8, 8);
    static readonly SemaphoreSlim ChatGate = new SemaphoreSlim(1, 1);
    static readonly SemaphoreSlim ModelGate = new SemaphoreSlim(1, 1);
    static TcpListener listener;
    static volatile bool closing;
    static string host, origin, prefix;
    static byte[] page, cachedPdf;
    static string cachedId;

    static int Main(string[] arguments)
    {
        Console.OutputEncoding = Encoding.UTF8;
        if (arguments.Length > 1 || arguments.Length == 1 && arguments[0] != "--test" && arguments[0] != "--no-open") return 2;
        bool test = arguments.Length == 1 && arguments[0] == "--test";
        try
        {
            using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("AT.lite"))
            using (var memory = new MemoryStream())
            {
                if (resource == null) throw new InvalidDataException();
                resource.CopyTo(memory);
                page = memory.ToArray();
            }
            var nonce = new byte[24];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(nonce);
            prefix = "/" + Convert.ToBase64String(nonce).Replace('+', '-').Replace('/', '_') + "/";
            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start(12);
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            host = "127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port;
            origin = "http://" + host;
            Console.WriteLine(origin + prefix);
            Console.Out.Flush();
            if (arguments.Length == 0)
            {
                try { Process.Start(origin + prefix); }
                catch (System.ComponentModel.Win32Exception) { Console.WriteLine("请将上一行地址复制到浏览器。"); }
            }
            while (!closing)
            {
                TcpClient client;
                try { client = listener.AcceptTcpClient(); }
                catch (SocketException) { if (closing) break; throw; }
                catch (ObjectDisposedException) { if (closing) break; throw; }
                if (!ConnectionGate.Wait(0)) { client.Close(); continue; }
                ThreadPool.QueueUserWorkItem(_ => Handle(client, test));
            }
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("砚台译稿启动失败。" + e.GetType().Name);
            return 1;
        }
        finally { if (listener != null) listener.Stop(); }
    }

    sealed class Request
    {
        public string Method, Target;
        public Dictionary<string,string> Headers = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        public int Length;
        public string Header(string name)
        {
            string value;
            return Headers.TryGetValue(name, out value) ? value : null;
        }
        public string ContentType
        {
            get { return (Header("Content-Type") ?? "").Split(';')[0].Trim(); }
        }
    }

    static Request ReadRequest(Stream http)
    {
        // Buffer one small HTTP/1 header. Read bodies by length and close each connection.
        var header = new MemoryStream();
        int tail = 0;
        while (header.Length < 16384)
        {
            int next = http.ReadByte();
            if (next < 0) return null;
            if (next > 126 || (next < 32 && next != 13 && next != 10 && next != 9)) return null;
            header.WriteByte((byte)next);
            tail = (tail << 8) | next;
            if (tail == 0x0d0a0d0a) break;
        }
        if (tail != 0x0d0a0d0a) return null;
        string[] lines = Encoding.ASCII.GetString(header.ToArray()).Split(new[] { "\r\n" }, StringSplitOptions.None);
        string[] start = lines[0].Split(' ');
        if (start.Length != 3 || start[2] != "HTTP/1.1") return null;
        var request = new Request { Method = start[0], Target = start[1] };
        for (int i = 1; i < lines.Length - 2; i++)
        {
            int colon = lines[i].IndexOf(':');
            if (colon <= 0) return null;
            string name = lines[i].Substring(0, colon);
            if (!HeaderName.IsMatch(name) || request.Headers.ContainsKey(name)) return null;
            request.Headers.Add(name, lines[i].Substring(colon + 1).Trim());
        }
        if (request.Header("Transfer-Encoding") != null || request.Header("Expect") != null) return null;
        string length = request.Header("Content-Length");
        if (length != null && (!int.TryParse(length, NumberStyles.None, CultureInfo.InvariantCulture, out request.Length) || request.Length < 0))
            return null;
        return request;
    }

    static byte[] ReadBody(Stream stream, int length)
    {
        var bytes = new byte[length];
        int offset = 0;
        while (offset < length)
        {
            int got = stream.Read(bytes, offset, length - offset);
            if (got == 0) throw new EndOfStreamException();
            offset += got;
        }
        return bytes;
    }

    static void Handle(TcpClient client, bool test)
    {
        try
        {
            using (client)
            using (NetworkStream network = client.GetStream())
            using (var input = new BufferedStream(network, 8192))
            {
                network.ReadTimeout = 12000;
                network.WriteTimeout = 15000;
                Stream stream = network;
                Request request = ReadRequest(input);
                if (request == null) { Error(stream, 400, "请求格式有误。"); return; }
                if (request.Header("Host") != host) { Error(stream, 403, "本机地址不匹配。"); return; }
                string target = request.Target;
                if (!target.StartsWith(prefix, StringComparison.Ordinal))
                { Error(stream, 404, "工作台地址无效。"); return; }
                string route = target.Substring(prefix.Length);
                if (request.Method == "GET" && route == "" && request.Length == 0)
                {
                    Reply(stream, 200, "text/html; charset=utf-8", page);
                    return;
                }
                if (request.Method != "POST" || request.Header("Origin") != origin ||
                    request.Header("X-AT") != "1")
                {
                    Error(stream, 403, "请从本机工作台发起操作。");
                    return;
                }
                if (route == "shutdown" && request.Length <= 16)
                {
                    ReadBody(input, request.Length);
                    if (!ModelGate.Wait(0))
                    { Error(stream, 409, "模型请求尚未结束。"); return; }
                    if (!ChatGate.Wait(0)) {
                        ModelGate.Release(); Error(stream,409,"对话请求尚未结束。"); return;
                    }
                    Json(stream, 200, new { ok = true });
                    closing = true;
                    listener.Stop();
                }
                else if (route.StartsWith("page?n=", StringComparison.Ordinal))
                {
                    int number;
                    if (request.ContentType != "application/pdf" ||
                        !int.TryParse(route.Substring(7), NumberStyles.None, CultureInfo.InvariantCulture, out number) || number < 1)
                    { Error(stream, 400, "需要原始 PDF 和有效页码。"); return; }
                    if (request.Length > MaximumPdf) { Error(stream, 413, "PDF 超过 128 MiB。"); return; }
                    if (!PageGate.Wait(0)) { Error(stream, 409, "正在处理另一页。"); return; }
                    try
                    {
                        string docId = request.Header("X-AT-Document");
                        if (!Regex.IsMatch(docId ?? "", "^[a-f0-9]{64}$"))
                        { Error(stream, 400, "缺少文档标识。"); return; }
                        if(request.Length > 0) {
                            byte[] pdfBytes=ReadBody(input,request.Length);
                            using(var digest=SHA256.Create()){
                                string hash=BitConverter.ToString(digest.ComputeHash(pdfBytes)).Replace("-","").ToLowerInvariant();
                                if(hash!=docId){ Error(stream,400,"文件校验未通过。"); return; }
                            }
                            cachedPdf=pdfBytes;cachedId=docId;
                        }
                        if(cachedPdf==null||cachedId!=docId)
                        { Error(stream,409,"文档已切换，请重新打开 PDF。"); return; }
                        object result=Render(cachedPdf,number).GetAwaiter().GetResult();
                        Json(stream, 200, result);
                    }
                    catch (ArgumentOutOfRangeException) { Error(stream, 400, "页码超出文档范围。"); }
                    catch (Exception) { Error(stream, 422, "无法渲染此 PDF。请检查文件或密码设置。"); }
                    finally { PageGate.Release(); }
                }
                else if(route=="recent-cache" || route=="open-cache" || route=="read-cache" || route=="save-cache")
                    WorkFiles(stream,input,request,route,test);
                else if(route=="crop" && request.ContentType=="image/png" && request.Length>0 && request.Length<12*1024*1024) {
                    try {
                        string raw=RecognizeArea(ReadBody(input,request.Length)).GetAwaiter().GetResult();
                        Json(stream,200,new {text=raw});
                    }catch(Exception){ Error(stream,422,"局部识别未成功，可手填原文。"); }
                }
                else if (route == "monitor" && request.Length == 0)
                    ReplyRelayMonitor(stream);
                else if (route == "translate" || route == "chat")
                {
                    string auth = request.Header("Authorization");
                    if (request.ContentType != "application/json" || request.Length == 0 ||
                        auth == null || !SafeBearer.IsMatch(auth))
                    { Error(stream, 400, "请填写 API Key 和有效请求。"); return; }
                    if (request.Length > MaximumApi) { Error(stream, 413, "翻译请求过大。"); return; }
                    Uri endpoint;
                    if (!TryEndpoint(request.Header("X-AT-Endpoint"), out endpoint))
                    {
                        ReadBody(input, request.Length);
                        Error(stream, 400, "请检查服务地址与接口协议。仅本机地址可使用 HTTP。"); return;
                    }
                    if (test)
                    {
                        ReadBody(input, request.Length);
                        Error(stream, 503, "本地测试模式未启用供应商。");
                        return;
                    }
                    var gate = route == "chat" ? ChatGate : ModelGate;
                    if (!gate.Wait(0)) { ReadBody(input,request.Length); Error(stream, 409, "该通道的上次请求尚未结束，请稍后重试。"); return; }
                    try
                    {
                        if (closing) { Error(stream, 409, "工作台正在关闭。"); return; }
                        RelayTrace trace = StartRelayTrace(route);
                        bool completed = false;
                        try { completed = Relay(stream, ReadBody(input, request.Length), auth, endpoint, trace); }
                        finally { FinishRelayTrace(trace, completed); }
                    }
                    finally { gate.Release(); }
                }
                else Error(stream, 404, "没有这个操作。");
            }
        }
        catch (IOException) { }
        catch (SocketException) { }
        catch (ObjectDisposedException) { }
        catch (Exception) { }
        finally { ConnectionGate.Release(); }
    }

    // Local work files contain text and drawing metadata. PDF bytes stay in RAM.
    static readonly object cacheGuard = new object();
    static readonly string cacheDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "InkstoneTranslate", "工作稿");
    const int CacheLimit = 12 * 1024 * 1024;
    static readonly Regex CacheDocumentId = new Regex(@"\A[a-f0-9]{64}\z");
    static readonly Regex CacheFolderId = new Regex(@"\A[a-f0-9]{24}\z");
    static readonly Regex CacheSecret = new Regex(
        @"(?:\bsk-[A-Za-z0-9_-]{16,}|\bBearer[ \t]+[A-Za-z0-9._~+/=-]{12,})", RegexOptions.IgnoreCase);
    static readonly Regex CacheMarkdown = new Regex(
        @"\A\uFEFF?# AT 全文翻译稿[ \t]*\r?\n[ \t\r\n]*<!-- AT-MARKDOWN [123] -->[ \t]*(?:\r?\n|$)");
    static readonly string[] CacheFields = {"id", "md", "terms", "history", "saved", "name"};
    static readonly string[] ProgressFields = {"total", "done", "uncertain", "pending", "page", "review", "opening", "started", "autoSave"};

    static bool IsCacheDocumentId(string id) {
        return id != null && CacheDocumentId.IsMatch(id);
    }
    static void CheckDir(string path) {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new IOException("链接路径");
    }

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    struct CacheFileInfo {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetFileInformationByHandle(
        Microsoft.Win32.SafeHandles.SafeFileHandle file, out CacheFileInfo info);

    static FileStream OpenCacheFile(string path) {
        CheckDir(path);
        var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        try {
            CacheFileInfo info;
            if (!GetFileInformationByHandle(file.SafeFileHandle, out info) || info.Links != 1 ||
                (info.Attributes & (uint)FileAttributes.ReparsePoint) != 0 || file.Length > CacheLimit)
                throw new IOException("缓存路径或大小无效");
            return file;
        } catch {
            file.Dispose();
            throw;
        }
    }

    static byte[] ReadCacheFile(string path) {
        using (var file = OpenCacheFile(path)) {
            byte[] data = new byte[(int)file.Length];
            for (int offset = 0; offset < data.Length;) {
                int count = file.Read(data, offset, data.Length - offset);
                if (count == 0) throw new EndOfStreamException();
                offset += count;
            }
            return data;
        }
    }

    static JavaScriptSerializer CacheSerializer() {
        return new JavaScriptSerializer {MaxJsonLength=CacheLimit, RecursionLimit=16};
    }
    static object CacheValue(Dictionary<string, object> map, string key) {
        object value;
        return map.TryGetValue(key, out value) ? value : null;
    }
    static int GetPageNumber(object value, int minimum, int maximum) {
        if (!(value is int) || (int)value < minimum || (int)value > maximum)
            throw new InvalidDataException("缓存页码无效");
        return (int)value;
    }

    static int ProgressCount(Dictionary<string,object> progress, string field, int total) {
        if (!progress.ContainsKey(field)) return 0;
        var list = progress[field] as System.Collections.IList;
        if (list == null || list.Count > total) throw new InvalidDataException("缓存进度无效");
        var pages = new HashSet<int>();
        foreach (object item in list) {
            if (!pages.Add(GetPageNumber(item, 1, total))) throw new InvalidDataException("缓存进度页码重复");
        }
        return pages.Count;
    }
    static int LegacyTotal(string md) {
        return Regex.Matches(md, @"^## 第 [1-9][0-9]* 页\r?\n(?:\r?\n)*<!-- AT-PAGE ", RegexOptions.Multiline).Count;
    }

    static void CheckCacheHistory(System.Collections.IList history) {
        if (history == null) throw new InvalidDataException("缓存对话格式无效");
        foreach (object value in history) {
            var entry = value as Dictionary<string,object>;
            var turns = entry == null ? null : CacheValue(entry, "turns") as System.Collections.IList;
            if (turns == null || entry.Count != 2) throw new InvalidDataException("缓存对话格式无效");
            GetPageNumber(CacheValue(entry, "page"), 1, 100000);
            foreach (object item in turns) {
                var turn = item as Dictionary<string,object>;
                if (turn == null || turn.Count != 2 || !(CacheValue(turn, "question") is string) ||
                    !(CacheValue(turn, "reply") is string))
                    throw new InvalidDataException("缓存对话含未知字段");
            }
        }
    }

    sealed class CacheSummary {
        public string id { get; set; }
        public string name { get; set; }
        public string saved { get; set; }
        public int total { get; set; }
        public int completed { get; set; }
        public int uncertain { get; set; }
    }

    static CacheSummary ValidateCache(byte[] data, string id, string folderId) {
        JavaScriptSerializer serializer = CacheSerializer();
        var record = serializer.Deserialize<Dictionary<string,object>>(Utf8.GetString(data));
        if (record == null || (record.Count != 6 && record.Count != 7))
            throw new InvalidDataException("缓存格式无效");
        foreach (string key in CacheFields) if (!record.ContainsKey(key)) throw new InvalidDataException("缓存字段缺失");
        bool hasProgress = record.ContainsKey("progress");
        if ((record.Count == 7) != hasProgress) throw new InvalidDataException("缓存含未知字段");
        string document = record["id"] as string;
        string name = record["name"] as string;
        string md = record["md"] as string;
        string saved = record["saved"] as string;
        DateTimeOffset time;
        if (!IsCacheDocumentId(document) || (id != null && id != document) ||
            !document.StartsWith(folderId, StringComparison.Ordinal) ||
            String.IsNullOrWhiteSpace(name) || name.Length > 255 || name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            md == null || !CacheMarkdown.IsMatch(md) ||
            !(record["terms"] is string) || !(record["history"] is System.Collections.IList) ||
            saved == null || saved.Length > 40 || saved.IndexOf('T') < 0 ||
            !DateTimeOffset.TryParse(saved, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out time))
            throw new InvalidDataException("缓存正文或标识无效");

        CheckCacheHistory(record["history"] as System.Collections.IList);
        // Match after JSON decoding too, so an encoded credential cannot leak through the list.
        if (CacheSecret.IsMatch(serializer.Serialize(record))) throw new InvalidDataException("工作稿可能包含密钥");
        int total = LegacyTotal(md), done = 0, uncertain = 0;
        if (hasProgress) {
            var progress = record["progress"] as Dictionary<string,object>;
            if (progress == null) throw new InvalidDataException("缓存进度格式无效");
            foreach (string field in progress.Keys)
                if (Array.IndexOf(ProgressFields, field) == -1) throw new InvalidDataException("缓存进度含未知字段");
            if (progress.ContainsKey("total")) total = GetPageNumber(progress["total"], 0, 100000);
            done = ProgressCount(progress, "done", total);
            uncertain = ProgressCount(progress, "uncertain", total);
            ProgressCount(progress, "pending", total);
            if (progress.ContainsKey("page")) GetPageNumber(progress["page"], 0, total);
            if (progress.ContainsKey("opening") && (!(progress["opening"] is string) || ((string)progress["opening"]).Length>1600))
                throw new InvalidDataException("首条消息格式无效");
            if (progress.ContainsKey("autoSave") && !(progress["autoSave"] is bool)) throw new InvalidDataException("保存选项格式无效");
            if (progress.ContainsKey("started") && !(progress["started"] is bool))throw new InvalidDataException("对话状态无效");
            if (progress.ContainsKey("review") && Array.IndexOf(new[]{"none","waiting","confirmed"},progress["review"] as string)<0)
                throw new InvalidDataException("缓存复核状态无效");
        }
        return new CacheSummary {id=document, name=name, saved=time.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture),
            completed=done, total=total, uncertain=uncertain};
    }

    static CacheSummary[] RecentCache(string root) {
        var jobs = new List<CacheSummary>();
        foreach (string folder in Directory.EnumerateDirectories(root)) {
            string folderId = Path.GetFileName(folder);
            if (!CacheFolderId.IsMatch(folderId)) continue;
            try {
                CheckDir(folder);
                string path = Path.Combine(folder, "工作稿.json");
                jobs.Add(ValidateCache(ReadCacheFile(path), null, folderId));
            } catch (IOException) {
                // One invalid or interrupted save must not hide the other jobs.
            } catch (UnauthorizedAccessException) {
            } catch (InvalidDataException) {
            } catch (ArgumentException) {
            } catch (InvalidOperationException) {
            }
        }
        jobs.Sort((a, b) => StringComparer.Ordinal.Compare(b.saved, a.saved));
        if (jobs.Count > 30) jobs.RemoveRange(30, jobs.Count - 30);
        return jobs.ToArray();
    }

    static void WorkFiles(Stream local, Stream input, Request req, string route, bool test) {
        if (req.Length > CacheLimit) {Error(local,413,"工作稿超过 12 MB，请导出 Markdown。");return;}
        byte[] data = ReadBody(input, req.Length);
        string id = req.Header("X-AT-Document");
        if (route != "open-cache" && route != "recent-cache" && (!IsCacheDocumentId(id) || id != cachedId)) {
            Error(local,409,"请重新打开对应的 PDF。");return;
        }
        try {
            lock (cacheGuard) {
                bool isolated = test || (Environment.GetCommandLineArgs().Length == 2 &&
                    Environment.GetCommandLineArgs()[1] == "--no-open" && Environment.GetEnvironmentVariable("AT_FIXTURE") == "1");
                string root = isolated ? Path.Combine(Path.GetTempPath(),"AT-check-"+prefix.Trim('/')) : cacheDir;
                if (!isolated) {
                    string parent = Path.GetDirectoryName(root);
                    CheckDir(Path.GetDirectoryName(parent));
                    Directory.CreateDirectory(parent); CheckDir(parent);
                }
                Directory.CreateDirectory(root); CheckDir(root);
                if (route == "recent-cache") {
                    Json(local,200,new {jobs=RecentCache(root)});
                    return;
                }
                string folderId = IsCacheDocumentId(id) && id == cachedId ? id.Substring(0,24) : null;
                string folder = folderId == null ? root : Path.Combine(root,folderId);
                if (route == "open-cache") {
                    if (!Directory.Exists(folder)) folder = root;
                    CheckDir(folder);
                    if (!isolated) Process.Start(new ProcessStartInfo(folder) {UseShellExecute=true});
                    Json(local,200,new {path=folder});return;
                }
                if (folderId == null) {Error(local,409,"请重新打开对应的 PDF。");return;}
                string path = Path.Combine(folder,"工作稿.json");
                if (route == "read-cache") {
                    if (Directory.Exists(folder)) CheckDir(folder);
                    if (!File.Exists(path)) {Json(local,200,new {empty=true});return;}
                    byte[] payload = ReadCacheFile(path);
                    ValidateCache(payload,id,folderId);
                    Reply(local,200,"application/json; charset=utf-8",payload);
                    return;
                }
                if (route != "save-cache") throw new InvalidDataException("缓存操作无效");
                ValidateCache(data,id,folderId);
                Directory.CreateDirectory(folder); CheckDir(folder);
                if (File.Exists(path)) {
                    using (OpenCacheFile(path)) { }
                }
                string tmp = Path.Combine(folder,Guid.NewGuid().ToString("N")+".tmp");
                try {
                    using (var file = new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None)) file.Write(data,0,data.Length);
                    if (File.Exists(path)) File.Replace(tmp,path,null); else File.Move(tmp,path);
                } finally {
                    if (File.Exists(tmp)) File.Delete(tmp);
                }
                Json(local,200,new {ok=true});
            }
        } catch (Exception) {
            Error(local,409,"本机缓存读写失败。请检查文档或工作稿格式，必要时可导出 Markdown。");
        }
    }
    static async Task<string> RecognizeArea(byte[] png) {
        using(var mem=new InMemoryRandomAccessStream()){
            using(var writer=new DataWriter(mem)){
                writer.WriteBytes(png);await AwaitWinRT((IAsyncOperation<uint>)writer.StoreAsync());writer.DetachStream();
            }
            mem.Seek(0);
            var decoder=await AwaitWinRT(BitmapDecoder.CreateAsync(BitmapDecoder.PngDecoderId,mem));
            if(decoder.PixelWidth>3200||decoder.PixelHeight>3200)throw new InvalidDataException();
            var engine=OcrEngine.TryCreateFromLanguage(new Language("en-US"))??OcrEngine.TryCreateFromUserProfileLanguages();
            if(engine==null)return "";
            using(var image=await AwaitWinRT(decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8,BitmapAlphaMode.Ignore))){
                var result=await AwaitWinRT(engine.RecognizeAsync(image));
                return result.Text;
            }
        }
    }

    static async Task<object> Render(byte[] input, int number)
    {
        using (var source = new InMemoryRandomAccessStream())
        using (var writer = new DataWriter(source))
        {
            writer.WriteBytes(input);
            await AwaitWinRT((IAsyncOperation<uint>)writer.StoreAsync());
            writer.DetachStream();
            source.Seek(0);
            PdfDocument document = await AwaitWinRT(PdfDocument.LoadFromStreamAsync(source));
            if (number > document.PageCount) throw new ArgumentOutOfRangeException("number");
            using (PdfPage pdfPage = document.GetPage((uint)(number - 1)))
            using (var image = new InMemoryRandomAccessStream())
            {
                double scale = Resolution / Math.Max(pdfPage.Size.Width, pdfPage.Size.Height);
                uint width = (uint)Math.Max(1, Math.Round(scale * pdfPage.Size.Width));
                uint height = (uint)Math.Max(1, Math.Round(scale * pdfPage.Size.Height));
                await AwaitWinRT(pdfPage.RenderToStreamAsync(image, new PdfPageRenderOptions
                {
                    DestinationWidth = width,
                    DestinationHeight = height,
                    BitmapEncoderId = BitmapEncoder.PngEncoderId
                }));
                image.Seek(0);
                var decoder = await AwaitWinRT(BitmapDecoder.CreateAsync(image));
                double shrink = Math.Min(1.0, (double)Resolution / Math.Max(decoder.PixelWidth, decoder.PixelHeight));
                width = (uint)Math.Max(1, Math.Round(shrink * decoder.PixelWidth));
                height = (uint)Math.Max(1, Math.Round(shrink * decoder.PixelHeight));
                var lines = new List<object>();
                bool recognized = false;
                using (var bitmap = await AwaitWinRT(decoder.GetSoftwareBitmapAsync(
                    BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore,
                    new BitmapTransform { ScaledWidth = width, ScaledHeight = height },
                    ExifOrientationMode.IgnoreExifOrientation, ColorManagementMode.DoNotColorManage)))
                using (var encoded = new InMemoryRandomAccessStream())
                {
                    try
                    {
                        var engine = OcrEngine.TryCreateFromLanguage(new Language("en-US"))
                            ?? OcrEngine.TryCreateFromUserProfileLanguages();
                        if (engine != null && Math.Max(width, height) <= OcrEngine.MaxImageDimension)
                        {
                            OcrResult result = await AwaitWinRT(engine.RecognizeAsync(bitmap));
                            foreach (OcrLine line in result.Lines)
                            {
                                double left = double.PositiveInfinity, top = left, right = 0, bottom = 0;
                                foreach (OcrWord word in line.Words)
                                {
                                    var rect = word.BoundingRect;
                                    left = Math.Min(left, rect.X);
                                    top = Math.Min(top, rect.Y);
                                    right = Math.Max(right, rect.Right);
                                    bottom = Math.Max(bottom, rect.Bottom);
                                }
                                if (left < right && top < bottom)
                                {
                                    var box = new[] { Math.Max(0, left), Math.Max(0, top),
                                        Math.Min(width, right), Math.Min(height, bottom) };
                                    if (box[0] < box[2] && box[1] < box[3]) lines.Add(new { text = line.Text, box });
                                }
                            }
                            recognized = true;
                        }
                    }
                    catch (Exception) { lines.Clear(); }
                    var rendered = image;
                    if (shrink < 1)
                    {
                        var encoder = await AwaitWinRT(BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId, encoded));
                        encoder.SetSoftwareBitmap(bitmap);
                        await AwaitWinRT(encoder.FlushAsync());
                        rendered = encoded;
                    }
                    rendered.Seek(0);
                    using (var reader = new DataReader(rendered))
                    {
                        uint size = checked((uint)rendered.Size);
                        uint loaded = await AwaitWinRT((IAsyncOperation<uint>)reader.LoadAsync(size));
                        if (loaded != size) throw new EndOfStreamException();
                        var png = new byte[size];
                        reader.ReadBytes(png);
                        return new
                        {
                            pages = document.PageCount, width, height,
                            image = "data:image/png;base64," + Convert.ToBase64String(png),
                            lines, ocr = recognized
                        };
                    }
                }
            }
        }
    }

    sealed class RelayTrace {
        public long Id;
        public string Channel;
        public string Stage;
        public int? Http;
        public long Sent;
        public long Received;
        public long Elapsed;
        public string Started;
        public Stopwatch Clock;
    }

    const int RelayTraceLimit = 100;
    static readonly object relayTraceLock = new object();
    static readonly List<RelayTrace> relayTraces = new List<RelayTrace>();
    static long nextRelayTraceId;

    static RelayTrace StartRelayTrace(string channel) {
        lock (relayTraceLock) {
            var entry = new RelayTrace {
                Id = ++nextRelayTraceId,
                Channel = channel,
                Stage = "starting",
                Clock = Stopwatch.StartNew(),
                Started = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture)
            };
            if (relayTraces.Count == RelayTraceLimit) relayTraces.RemoveAt(0);
            relayTraces.Add(entry);
            return entry;
        }
    }

    static void UpdateRelayTrace(RelayTrace entry, string stage = null, int? http = null,
                                 int sent = 0, int received = 0) {
        lock (relayTraceLock) {
            if (stage != null) entry.Stage = stage;
            if (http.HasValue) entry.Http = http;
            entry.Sent += sent;
            entry.Received += received;
        }
    }

    static void FinishRelayTrace(RelayTrace entry, bool completed) {
        lock (relayTraceLock) {
            entry.Elapsed = entry.Clock.ElapsedMilliseconds;
            entry.Clock = null;
            entry.Stage = completed ? "completed" : "failed";
        }
    }

    static void ReplyRelayMonitor(Stream output) {
        object[] rows;
        lock (relayTraceLock) {
            rows = new object[relayTraces.Count];
            for (int i = 0; i < rows.Length; i++) {
                RelayTrace entry = relayTraces[rows.Length - i - 1];
                rows[i] = new {
                    id = entry.Id, channel = entry.Channel, stage = entry.Stage, http = entry.Http,
                    sent = entry.Sent, received = entry.Received,
                    ms = entry.Clock == null ? entry.Elapsed : entry.Clock.ElapsedMilliseconds,
                    started = entry.Started
                };
            }
        }
        Json(output, 200, new { rows });
    }

    static bool Relay(Stream local, byte[] input, string auth, Uri endpoint, RelayTrace trace)
    {
        // Forward the provider response byte-for-byte. Never follow a provider redirect.
        var upstream = (HttpWebRequest)WebRequest.Create(endpoint);
        if (endpoint.IsLoopback) upstream.Proxy = null;
        upstream.ServicePoint.Expect100Continue = false;
        upstream.Method = "POST";
        upstream.AllowAutoRedirect = false;
        upstream.ContentType = "application/json";
        upstream.Accept = "text/event-stream, application/json";
        upstream.Headers[HttpRequestHeader.Authorization] = auth;
        upstream.ContentLength = input.Length;
        upstream.Timeout = 180000;
        upstream.ReadWriteTimeout = 90000;
        upstream.KeepAlive = false;
        HttpWebResponse response;
        try
        {
            UpdateRelayTrace(trace, "uploading");
            using (Stream upload = upstream.GetRequestStream()) {
                upload.Write(input, 0, input.Length);
                UpdateRelayTrace(trace, sent: input.Length);
            }
            UpdateRelayTrace(trace, "waiting");
            response = (HttpWebResponse)upstream.GetResponse();
        }
        catch (WebException ex)
        {
            using (var failure = ex.Response as HttpWebResponse)
            if (failure != null)
            {
                int code = (int)failure.StatusCode;
                UpdateRelayTrace(trace, http: code);
                Error(local, code >= 400 && code <= 599 ? code : 502, "供应商返回 HTTP " + code + "。");
            }
            else Error(local, 502, "未能连接模型服务，请检查网络。");
            return false;
        }
        using (response)
        {
            int status = (int)response.StatusCode;
            UpdateRelayTrace(trace, http: status);
            if (status < 200 || status >= 300)
            { Error(local, 502, "供应商未接受请求（HTTP " + status + "）。"); return false; }
            string contentType = (response.ContentType ?? "").Split(';')[0];
            if (contentType != "text/event-stream" && contentType != "application/json")
            { Error(local, 502, "供应商返回了无法解析的格式。"); return false; }
            UpdateRelayTrace(trace, "streaming");
            Header(local, 200, contentType + "; charset=utf-8", null);
            local.Flush();
            using (Stream source = response.GetResponseStream())
            {
                var buffer = new byte[8192];
                int count, total = 0;
                while ((count = source.Read(buffer, 0, buffer.Length)) > 0)
                {
                    total += count;
                    UpdateRelayTrace(trace, received: count);
                    if (total > MaximumReply) return false;
                    local.Write(buffer, 0, count);
                    local.Flush();
                }
            }
        }
        return true;
    }

    static Task<T> AwaitWinRT<T>(IAsyncOperation<T> operation)
    {
        var completion = new TaskCompletionSource<T>();
        operation.Completed = (sender, status) =>
        {
            try { completion.TrySetResult(sender.GetResults()); }
            catch (Exception exception) { completion.TrySetException(exception); }
        };
        return completion.Task;
    }

    static Task AwaitWinRT(IAsyncAction operation)
    {
        var completion = new TaskCompletionSource<object>();
        operation.Completed = (sender, status) =>
        {
            try { sender.GetResults(); completion.TrySetResult(null); }
            catch (Exception exception) { completion.TrySetException(exception); }
        };
        return completion.Task;
    }

    static void Header(Stream stream, int status, string media, int? length)
    {
        var builder = new StringBuilder();
        builder.Append("HTTP/1.1 ").Append(status).Append(status == 200 ? " OK\r\n" : " Error\r\n");
        builder.Append("Connection: close\r\nContent-Type: ").Append(media).Append("\r\n");
        if (length.HasValue) builder.Append("Content-Length: ").Append(length.Value).Append("\r\n");
        builder.Append("Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n");
        builder.Append("Content-Security-Policy: ").Append(Policy).Append("\r\n\r\n");
        byte[] header = Encoding.ASCII.GetBytes(builder.ToString());
        stream.Write(header, 0, header.Length);
    }

    static void Reply(Stream stream, int status, string media, byte[] data)
    {
        Header(stream, status, media, data.Length);
        stream.Write(data, 0, data.Length);
        stream.Flush();
    }

    static void Json(Stream stream, int status, object value)
    {
        var json = new JavaScriptSerializer { MaxJsonLength = 24 * 1024 * 1024 };
        Reply(stream, status, "application/json; charset=utf-8", Utf8.GetBytes(json.Serialize(value)));
    }

    static void Error(Stream stream, int status, string detail)
    {
        Json(stream, status, new { error = detail });
    }
}
