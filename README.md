# Mesa electoral

Simulador de presidente de mesa electoral para TikTok LIVE, en 3D (Three.js) y en horizontal 16:9.
Vista en primera persona con cuatro urnas: PP, VOX, PSOE y FRENTE AMPLIO.

## En línea

Desplegado en Render (repo `dicomi91elgrande/mesa-electoral`, rama main, auto-deploy):

- Juego: https://mesa-electoral-r0ck.onrender.com/
- Panel: https://mesa-electoral-r0ck.onrender.com/panel
- WebHook: https://mesa-electoral-r0ck.onrender.com/webhook
- Widget de la cola (fuente aparte, fondo transparente): https://mesa-electoral-r0ck.onrender.com/cola
  Opciones: `?n=5` cuántos siguientes, `?horizontal` en tira, `?sinahora` sin quien vota ahora, `?fondo` fondo oscuro.
  Necesita que el juego esté abierto: es el juego quien le manda la cola.

Cada `git push` redepliega; los votos no se pierden porque viven en el navegador del juego.

## Arrancar en local

`iniciar.bat` (o `python server.py`) y abrir:

- Juego: http://localhost:3230/
- Panel de pruebas: http://localhost:3230/panel
- Demo con público simulado: http://localhost:3230/?demo

## Reglas

| Regalo | Efecto |
| --- | --- |
| Comentar `yo` | Entra en la cola gratis con 1 voto, una vez por elecciones (hasta el siguiente conteo). |
| Cualquiera | Entra en la cola para votar. 1 moneda = 1 voto. Si regala más mientras espera, se suma. |
| Mishka Bear | **Ciberataque**: el ordenador sale hackeado y un partido al azar gana o pierde 50 votos. |
| Confetti | **Mitin**: elige partido por el chat y sus votos valen doble durante 2 minutos (temporizador en pantalla). Otro mitin del mismo partido suma 2 minutos más. |
| Money Gun | **Pucherazo**: soborna al presidente y elige de qué urna se quitan 500 votos. |
| Galaxy | **Atraco**: elige una urna y se la lleva. 60 s para que alguien llame a la policía. |
| Giraffe | **Policía**: si hay un atraco en marcha, detienen al ladrón y la urna vuelve con sus votos. Sin atraco, vota como un regalo normal. |

- Los cuatro primeros votantes de la cola esperan de pie en fila junto a la entrada.
- La cola: primero los regalos especiales (mitin, pucherazo, atraco), por llegada; luego quien regaló, ordenado por
  monedas (más monedas, antes); al final quien entró con `yo`, por llegada.
  Si alguien que entró con `yo` regala mientras espera, pasa al grupo de los regalos y conserva su voto gratis.
- En la mesa: el presidente pide el DNI, que sale en grande 5 s (foto de perfil y nombre) y desaparece. Después aparece
  en grande «Pon en el chat para quién va tu voto» con el reloj de 20 s; al contestar se quita y se ve cómo vota.
  El espectador contesta con el número o el partido: `1` o `pp`, `2` o `vox`, `3` o `psoe`, `4` o `frente amplio`
  (los números existen porque TikTok censura «pp» en el chat).
- Voto en blanco: si contesta `blanco`, se le ve meter un papel en blanco en el sobre y echarlo en una urna cualquiera.
  No suma a ningún partido ni sale en el escrutinio: solo se cuenta en la pantalla del ordenador («En blanco: N»).
- Voto nulo: si contesta `nulo`, si nombra dos opciones en el mismo mensaje («pp y vox»), o si no se decide y pulsas
  «Siguiente». El presidente estampa NULO en la papeleta y la tira a la papelera de la mesa. Igual que el blanco, solo se
  cuenta en el ordenador («Nulos: N»).
- Interventores: quien más votos le ha dado a cada partido en las elecciones en curso se queda en la sala como su
  interventor, vestido del color del partido y con la acreditación al cuello, merodeando por el lado izquierdo.
  Si otro le supera, le sustituye. Se marchan con el conteo final, o si su urna vuelve a cero tras un atraco.
- Al llegar el reloj a cero **no pasa solo**: espera a «Siguiente». Con `?auto` en la dirección pasa solo.
- Mientras una urna está robada no se puede votar ni actuar sobre ella. Si nadie llama a la policía,
  vuelve una urna vacía y ese partido empieza de cero.
- Los regalos especiales no dan votos.

## Controles del presidente

| Acción | Tecla (ventana del juego activa) | Atajo global (`atajos.ahk`) | URL (Stream Deck) |
| --- | --- | --- | --- |
| Siguiente | `N`, `→` o espacio | Ctrl+Alt+Shift+S | `/do/siguiente` |
| Conteo final | `C` (otra vez para cerrar) | Ctrl+Alt+Shift+C | `/do/conteo` |
| Decidir a mano por quien está en la mesa | `1` PP · `2` VOX · `3` PSOE · `4` FRENTE AMPLIO | — | `/do/pp` `/do/vox` `/do/psoe` `/do/fa` |

Stream Deck: «Perfil 5», teclas SIGUIENTE y CONTEO FINAL (acción Sitio web, GET en segundo plano a las URL de Render; no necesitan `atajos.ahk`).
Copia del perfil vacío original en `streamdeck-perfil5-backup.sdProfile`.

Cámara: arrastra con el ratón para girar la vista, rueda para acercar o alejar y doble clic para volver al centro.

Sonido: música de fondo y efectos sintetizados (sin archivos). `M` = música sí/no, `0` = silencio total; `?mudo` arranca en silencio.
El navegador solo deja sonar tras un clic en la página: hay un aviso en pantalla hasta entonces.

El conteo vacía las urnas una a una, muestra el ganador y deja todo a cero. Quien estaba en la mesa vuelve a la cola.
Si en ese momento hay una urna robada, cuenta como perdida.

## Interactive / TikFinity

Dos acciones WebHook (POST, JSON) a `/webhook`, en los eventos Chat y Gift (mínimo 1 moneda):

```
{"event":"comment","username":"{username}","nickname":"{nickname}","imgprofile":"{imgprofile}","comment":"{comment}"}
{"event":"gift","username":"{username}","nickname":"{nickname}","imgprofile":"{imgprofile}","coins":"{coins}","giftid":"{giftid}","giftname":"{giftname}"}
```

## Repetidor local (para directos con mucho chat)

Interactive manda los webhooks de uno en uno y espera cada respuesta: contra Render son unos 0,2 s por evento (5 por
segundo) y con mucho chat se acumulan minutos de retraso. `relay.py` corre en el PC, responde al instante, descarta
los comentarios que no sirven y reenvía el resto a Render en bloques.

- Arrancar: `iniciar-relay.bat` (o `python relay.py`). Estado: http://127.0.0.1:3231/
- En Interactive, las acciones `Mesa chat` y `Mesa regalo` deben apuntar a `http://127.0.0.1:3231/webhook`.
- En Interactive, `Mesa chat` va en la Pantalla 2 y `Mesa regalo` en la Pantalla 1: cada pantalla tiene su propia cola,
  así un comentario no espera detrás de una ráfaga de regalos.
- Medido contra Render con 50 usuarios mandando 150 rosas por segundo: el comentario de quien vota llega en unos
  0,35 s (peor caso 0,5 s). No incluye lo que tarden TikTok e Interactive en entregar el evento.
- Si el repetidor no está abierto, Interactive no entrega nada: o se arranca antes del directo, o se vuelve a poner
  la dirección de Render en las dos acciones.

## Cómo está hecho

- `server.py`: solo clasifica y reenvía eventos (SSE). Qué regalo hace qué está arriba, en `ESPECIALES`;
  las palabras de cada partido, en `PARTIDOS`.
- `juego.js`: escena, personajes y toda la partida. Votos, cola y atracos se guardan en el `localStorage`
  del navegador, así que recargar la página o reiniciar el servidor no borra nada. `?nuevo` empieza de cero.
  Cantidades (20 s, 60 s, 50, 500) en `CFG`, al principio.
- Pruebas desde la consola: `mesa.regalo('Ana', 50)`, `mesa.regalo('X', 1000, 'atraco')`, `mesa.chat('Ana', 'psoe')`,
  `mesa.cmd('conteo')`, `await mesa.avanzar(10)` (adelanta 10 s), `mesa.estado()`.
- `regalos.json` es el catálogo de regalos (se regenera con `actualizar_regalos.py`).

## Pendiente

- Probar en un directo. En Interactive ya existe el perfil «electoral» con las acciones `Mesa chat` y `Mesa regalo`
  (eventos Chat global y Gift mínimo 1 moneda) apuntando al webhook de Render.
- Abrir el juego en una sola ventana: cada ventana lleva su propia partida.
