"""Session tests: python3 -m unittest tests/session.py"""
import http.client,importlib.util,os,tempfile,threading,time,unittest
from pathlib import Path
os.environ.update(DASH_PASSWORD='test-password',DASH_SESSION_SALT='test-salt',DASH_PUSH_TOKEN='test-token',DASH_DATA_DIR=tempfile.mkdtemp())
spec=importlib.util.spec_from_file_location('server',Path(__file__).resolve().parent.parent/'server.py');srv=importlib.util.module_from_spec(spec);spec.loader.exec_module(srv)
class Session(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.s=srv.ThreadingHTTPServer(('127.0.0.1',0),srv.Handler);cls.s.daemon_threads=True;threading.Thread(target=cls.s.serve_forever,daemon=True).start()
 def req(self,method,path,body=None,**h):
  c=http.client.HTTPConnection('127.0.0.1',self.s.server_port);c.request(method,path,body,{k.replace('_','-'):v for k,v in h.items()});r=c.getresponse();r.read();return r
 def token(self,age):
  old=srv.AGE;srv.AGE=age
  try:return srv.signed_session()
  finally:srv.AGE=old
 def test_login_cookie(self):
  r=self.req('POST','/login','dm-overview-access-code=test-password');c=r.getheader('Set-Cookie')
  self.assertEqual(r.status,303);self.assertIn('SameSite=Lax',c);self.assertIn('HttpOnly',c);self.assertIn('Secure',c);self.assertIn(f'Max-Age={365*86400}',c)
 def test_renewal(self):
  self.assertIsNone(self.req('GET','/api/data',Cookie='dm_session='+self.token(srv.AGE)).getheader('Set-Cookie'))
  old=self.req('GET','/',Cookie='dm_session='+self.token(5*86400));self.assertEqual(old.status,200);self.assertIn('SameSite=Lax',old.getheader('Set-Cookie'))
 def test_rejects(self):
  self.assertEqual(self.req('GET','/api/data').status,401)
  self.assertEqual(self.req('GET','/api/data',Cookie='dm_session='+self.token(-5)).status,401)
  t=self.token(3600);self.assertEqual(self.req('GET','/api/data',Cookie='dm_session='+t[:-1]+('0' if t[-1]!='0' else '1')).status,401)
  self.assertEqual(self.req('POST','/logout','',Origin='https://evil.example').status,403)
  self.assertEqual(self.req('POST','/login','dm-overview-access-code=test-password',Origin='https://evil.example').status,403)
if __name__=='__main__':unittest.main()
