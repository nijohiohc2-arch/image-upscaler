# 로컬 테스트용 서버 (Netlify _headers 와 같은 COOP/COEP 적용)
import http.server, socketserver, sys
class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy','same-origin'); self.send_header('Cross-Origin-Embedder-Policy','require-corp'); self.send_header('Cache-Control','no-store'); super().end_headers()
H.extensions_map['.mjs']='text/javascript'; H.extensions_map['.wasm']='application/wasm'; H.extensions_map['.webmanifest']='application/manifest+json'
socketserver.TCPServer.allow_reuse_address=True
socketserver.ThreadingTCPServer(('127.0.0.1',int(sys.argv[1]) if len(sys.argv)>1 else 8765),H).serve_forever()
