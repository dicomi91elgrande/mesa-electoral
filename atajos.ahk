; Mesa electoral - atajos de teclado globales (AutoHotkey v2).
; Funcionan aunque la ventana activa no sea el juego. Cada atajo llama a una URL del servidor.
; Para cerrarlos: icono de la "H" verde en la bandeja del sistema -> Exit.
#Requires AutoHotkey v2.0
#SingleInstance Force
Persistent

BASE := "https://mesa-electoral-r0ck.onrender.com"     ; para probar en local: http://localhost:3230
TOKEN := ""                         ; si pones HOOK_TOKEN en el servidor, escríbelo aquí

A_IconTip := "Mesa electoral - atajos"

Do(action) {
    global BASE, TOKEN
    url := BASE "/do/" action "?x=1" (TOKEN != "" ? "&token=" TOKEN : "")
    try {
        req := ComObject("WinHttp.WinHttpRequest.5.1")
        req.Open("GET", url, true)
        req.Send()
        if !req.WaitForResponse(10)
            throw Error("timeout")
        if InStr(req.ResponseText, '"ok": true')
            return true
        SoundBeep 400, 150
    } catch {
        SoundBeep 250, 400          ; sin conexión con el servidor
    }
    return false
}

; Ctrl + Alt + Shift + letra  (cámbialas aquí si quieres otras teclas)
^!+s:: Do("siguiente")      ; S = Siguiente (pasa de quien no se decide; también cierra los resultados)
^!+c:: Do("conteo")         ; C = Conteo final (y otra vez para cerrar los resultados)
