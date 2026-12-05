# Campus em Dia

MVP mobile do grupo **Commit de Última Hora**, desenvolvido com Apache Cordova. O aplicativo permite registrar problemas de infraestrutura no campus, armazená-los no aparelho e compartilhá-los no Firebase/Firestore.

## Funcionalidades e requisitos

- **5 áreas/telas:** início, cadastro, ocorrências locais, comunidade e configurações;
- **SQLite:** insere e lista ocorrências persistentes no aparelho;
- **Firestore:** insere novos documentos e lista a coleção remota `ocorrencias`;
- **Firebase Authentication:** cadastro, verificação de e-mail e login exclusivo para `@sou.ufmt.br` e `@ic.ufmt.br`;
- **Mapa coletivo:** exibe no mapa do Campus Cuiabá as ocorrências com GPS compartilhadas por todos os usuários;
- **Câmera:** fotografa o problema ou escolhe uma imagem da galeria;
- **Geolocalização:** captura latitude, longitude e precisão;
- **Rede:** identifica conexão e impede tentativas remotas offline;
- **Dispositivo:** registra fabricante/modelo junto à ocorrência;
- busca local/remota, sincronização de pendências e visualização de detalhes.

A interface utiliza a cor institucional `#242379` e os arquivos digitais oficiais da marca UFMT disponibilizados pela Secomm, sem alteração de proporção. O mapa usa Leaflet com dados cartográficos do OpenStreetMap.

No navegador, o aplicativo usa `localStorage` como alternativa para testes. No APK, usa efetivamente o plugin SQLite.

## Preparar o projeto

Requisitos: Node.js, Java, Android SDK e as variáveis do SDK configuradas.

```powershell
npm install
npx cordova requirements android
```

Executar no navegador:

```powershell
npm start
```

Executar em aparelho/emulador Android:

```powershell
npm run android
```

Gerar o APK de depuração:

```powershell
npm run build
```

O APK será criado em `platforms/android/app/build/outputs/apk/debug/app-debug.apk`.

## Configurar o Firebase/Firestore

O repositório contém somente um modelo vazio em `www/js/firebase-config.js`. Para usar seu próprio ambiente:

1. Copie `www/js/firebase-config.js` para `www/js/firebase-config.local.js`.
2. Preencha o arquivo `.local.js` com a configuração fornecida em **Configurações do projeto → Geral → Seus aplicativos → SDK setup e configuração**.
3. Não remova `firebase-config.local.js` do `.gitignore`.

Depois:

1. No [console do Firebase](https://console.firebase.google.com/), abra **Authentication → Sign-in method**.
2. Adicione o provedor **E-mail/senha**, ative somente a primeira opção e salve.
3. Acesse **Firestore Database → Regras**.
4. Copie todo o conteúdo de `firestore.rules`, substitua as regras atuais e clique em **Publicar**.
5. Compile/instale o APK, crie uma conta institucional autorizada e abra o link de verificação recebido.
6. Faça login e cadastre uma ocorrência com GPS e “Compartilhar com a comunidade” marcado.

As regras exigem autenticação, e-mail verificado, domínio `@sou.ufmt.br` ou `@ic.ufmt.br` e conferem se o UID gravado na ocorrência pertence ao usuário que realizou a requisição. A Web API Key presente no aplicativo é um identificador público; a proteção dos dados é feita pela autenticação e pelas regras do Firestore.

## Segurança e publicação

- `firebase-config.local.js`, APKs, plataformas geradas, dependências, chaves de assinatura, arquivos de conta de serviço e a ficha real de integrantes são ignorados pelo Git.
- Nunca versione uma chave privada de conta de serviço, refresh token, senha, arquivo de assinatura ou keystore.
- A configuração Firebase de cliente será incorporada ao APK gerado e pode ser extraída. Isso é esperado: ela identifica o projeto, mas não autoriza acesso aos dados.
- A segurança efetiva depende das regras do Firestore, da verificação do e-mail, das restrições da Web API Key e, para um aplicativo real, do Firebase App Check.
- Antes de publicar, execute `npm test` e revise `git status` e `git diff --cached`.

## Bancos de dados utilizados

- **SQLite:** banco relacional local. A tabela `incidents` possui colunas, tipos, chave primária e linhas persistidas no aparelho.
- **Firestore:** banco NoSQL orientado a documentos. A coleção `ocorrencias` armazena os registros compartilhados e alimenta o mapa coletivo.

Portanto, a arquitetura é híbrida: relacional no aparelho e documental na nuvem.

## Plugins demonstrados

| Plugin | Uso no aplicativo |
| --- | --- |
| `cordova-sqlite-storage` | banco local, inserção, listagem e persistência |
| `cordova-plugin-camera` | câmera e galeria |
| `cordova-plugin-geolocation` | coordenadas e precisão do GPS |
| `cordova-plugin-network-information` | tipo e estado da conexão |
| `cordova-plugin-device` | fabricante, modelo e sistema do aparelho |

Biblioteca web adicional: `leaflet` 1.9.4 (licença BSD-2-Clause), empacotada localmente em `www/vendor/leaflet`. As imagens de mapa são carregadas do OpenStreetMap e exigem internet.

## Roteiro curto para o vídeo

1. Apresente a proposta e a tela inicial.
2. Abra **Registrar**, capture GPS e foto, preencha e salve.
3. Mostre o registro em **Mapa**, feche/reabra o app e comprove a persistência SQLite.
4. Toque em **Sincronizar** ou salve com compartilhamento ativo.
5. Abra **Comunidade** e mostre a listagem vinda do Firestore.
6. Mostre a barra de conexão e, nas configurações, as informações do dispositivo.

## Observações

- Fotos são reduzidas para até 900 × 900 e qualidade 45 para caber no documento do Firestore.
- Se uma inserção remota falhar, o dado continua salvo localmente e pode ser reenviado depois.
- Antes da entrega, confirme que Authentication está habilitado e que as regras foram publicadas.
- Use `INTEGRANTES.example.md` como modelo. `INTEGRANTES.md` é local e ignorado para evitar publicar nomes e RGAs por acidente.
