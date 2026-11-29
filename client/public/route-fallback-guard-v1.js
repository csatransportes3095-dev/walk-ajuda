(() => {
  'use strict';

  const rawPath = window.location.pathname || '/';
  let decodedPath = rawPath;
  try { decodedPath = decodeURIComponent(rawPath); } catch (_) {}
  const path = decodedPath.toLowerCase();

  // Alias digitado com acento: leva para a rota oficial sem acento.
  if (path === '/empréstimo') {
    window.location.replace('/emprestimo' + window.location.search + window.location.hash);
    return;
  }

  // Migrar links anteriores do H2 Android para a rota administrativa definitiva.
  // O destino continua protegido no React por AdminGuard e na API por adminProcedure.
  if (path === '/android' || path === '/android/' || path === '/admin/android' || path === '/admin/android/' ||
      path === '/adm/android' || path === '/adm/android/' || path === '/adimin/android/' ||
      (path === '/adimin/android' && rawPath !== '/ADIMIN/ANDROID')) {
    window.location.replace('/ADIMIN/ANDROID' + window.location.search + window.location.hash);
    return;
  }

  // Rotas conhecidas do H2. Qualquer rota pública fora desta lista não deve cair
  // no WelcomeScreen/PasswordGate antigo; vai para a entrada atual do sistema.
  const exact = new Set([
    '/', '/login', '/recuperarsenha', '/foto', '/sorteio', '/acompanhar', '/revendedor',
    '/pre-cadastro', '/consultar-cadastro', '/atualizarcadastro', '/locadora',
    '/gastos', '/emprestimo', '/cartoes', '/indicacoes', '/adimin/android', '/gerador-chassi', '/gerador-chassi/',
    '/adm/chassis', '/adm/chassis/', '/adm/placa', '/adm/placa/', '/h2chassis', '/h2chassis/', '/ajuda',
    '/video/tutorial', '/tutorial', '/bot', '/app', '/app-pro', '/vip', '/similaridade', '/404',
    '/jacaré', '/jacaré/', '/jacare', '/jacare/'
  ]);

  const prefixes = [
    '/admin/', '/adm/', '/h2ads', '/revendedor/', '/agendar/', '/confirmacao-foto/', '/orcamento/', '/recibo/',
    '/locadora/', '/cartoes/', '/video/', '/r/'
  ];

  // Apenas links individuais de orientacao do Pedido Entregue (token de 48 hex).
  // Login e conferencia do titular continuam obrigatorios na aplicacao e API.
  const deliveredGuideTokenRoute = /^\/pedido-entregue\/[a-f0-9]{48}\/?$/.test(path);
  const confirmationGuideTokenRoute = /^\/confirmacao-orientacoes\/[a-f0-9]{48}\/?$/.test(path);
  const known = confirmationGuideTokenRoute || deliveredGuideTokenRoute || exact.has(path) || prefixes.some(prefix => path.startsWith(prefix));
  if (!known) {
    const target = new URL('/login', window.location.origin);
    target.searchParams.set('rota_invalida', rawPath);
    window.location.replace(target.toString());
  }
})();
