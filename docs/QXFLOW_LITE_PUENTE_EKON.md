# QxFlow Reservas Lite y puente documental hacia la IA de EKON

Documento dirigido a **Gerencia** y a **Desarrollo Informático** del hospital.

QxFlow Reservas Lite es una vista de demostración, aislada y deliberadamente sencilla, del circuito de reservas del bloque quirúrgico. Sirve para enseñar el flujo completo sin el ruido del resto de módulos y sin utilizar datos reales.

## 1. Principios de seguridad de esta demostración

- Todos los pacientes, teléfonos, códigos de historia e iniciales son **ficticios** y están etiquetados como demostración (`HC-LITE-DEMO-…`, teléfono `600 000 000`).
- El estado vive en el navegador (`localStorage`, clave `qxflow:lite:v2:state`). No hay escritura en la base de datos de producción ni uso de APIs clínicas reales.
- La vista Lite solo se habilita en modo demostración. En un despliegue real muestra un aviso y no opera.
- El censado en EKON **nunca** se da por hecho: QxFlow solo marca «censado» cuando existe una confirmación comprobable.

## 2. Cómo abrir la vista Lite

1. Abra `/lite` en desarrollo local, en tests, en una **Preview de Vercel**, o con `NEXT_PUBLIC_QXFLOW_LITE_DEMO=1`. En producción real de Vercel `/lite` permanece bloqueado salvo ese flag explícito.
2. En la pantalla de acceso pulse **Abrir QxFlow Reservas Lite**, o entre directamente en `/lite`.
3. Elija el perfil demo: Administrativo / Gestión de citas (activo por defecto en Fase 1), Gestor o Gestor Anestesista. El perfil **Cirujano (fase futura · consulta)** queda preparado, pero no es el perfil de trabajo de esta fase.
4. Use **Restablecer Lite** para volver al juego de datos ficticios inicial.

No hace falta iniciar sesión con usuarios de producción.

## 2.1. Matriz de visibilidad por perfil

La proyección del calendario (`projectCalendarForRole`) aplica las mismas reglas de QxFlow: el cirujano solo ve lo propio (`booking:view:own`); Administración y Gestión ven el conjunto.

| Perfil | Ve todos los cirujanos | Ve casos/pacientes ficticios ajenos | Controla aperturas/cierres | Opera el circuito administrativo |
| --- | --- | --- | --- | --- |
| **Administrativa** | Sí | Sí | No | Sí (Fase 1, perfil por defecto) |
| **Gestor / Anestesia** | Sí | Sí | Sí | Sí, como coordinación |
| **Cirujano (fase futura · consulta)** | No | No. Los huecos ajenos se proyectan como **Ocupado** + duración | No | No. Puede consultar disponibilidad, ver su resumen ficticio y solicitar hueco a Administración |

En modo Cirujano el objeto que llega a la vista no contiene el nombre de otro cirujano ni iniciales, código demo, procedimiento o financiador de pacientes ajenos. El aislamiento no depende de ocultar datos solo con CSS.

## 3. Circuito completo de programación

El circuito que se enseña es este:

1. **Solicitud de disponibilidad.** El profesional pide un hueco (fecha, turno, duración, financiador).
2. **Reserva provisional.** El administrativo bloquea minutos en Q1, Q2, Q3 o Endoscopias, mañana o tarde, sin solapes. Una reserva provisional **nunca** equivale a un paciente confirmado. Si no llega la tabla multipaciente en el plazo configurable, QxFlow muestra un **aviso de expiración próxima** y solo después permite liberar el hueco.
3. **Carga de tabla multipaciente (simulada).** Un agente de IA en **modo sombra** extrae filas, detecta errores y duplicados, y **propone** el alta.
4. **Validación humana.** Nadie da de alta un caso porque lo haya dicho la IA. Una persona valida o rechaza cada propuesta.
5. **Financiación / autorización.** Privado, mutua o aseguradora. Mientras la autorización esté pendiente, el caso permanece provisional, aunque el financiador sea privado.
6. **Puente EKON.** Con la financiación aprobada se genera el documento de traspaso para la IA de historia clínica.
7. **Citación de preoperatorio.** Tras aprobar la financiación, QxFlow propone la consulta de preoperatorio más cercana (lunes o jueves).
8. **Cierre del jueves.** Checklist de la semana siguiente, llamadas y vista previa de correo a cada cirujano.

### Humanos + IA en modo sombra

La IA **propone**. No ejecuta altas, cierres, censados ni citas por sí sola.

La delegación es progresiva:

| Nivel | Qué hace la IA | Qué sigue haciendo una persona |
| --- | --- | --- |
| 0 | Nada. Solo trabajo humano. | Todo el circuito. |
| 1 | Extrae la tabla, señala errores/duplicados y propone altas. | Valida cada alta. |
| 2 | Además prepara el documento puente hacia EKON. | Revisa el documento, autoriza el envío y confirma el retorno de EKON. |

Este diseño permite enseñar automatización sin ceder el control clínico ni administrativo.

## 4. Calendario semanal

La parrilla cubre **lunes a viernes**, recursos **Q1, Q2, Q3 y Endoscopias**, turnos de **mañana y tarde**.

En cada hueco se muestran minutos:

- libres
- reservados provisionalmente
- confirmados
- bloqueados o limitados por capacidad

El **estado del caso** (libre / reserva provisional / confirmado / incidencia bloqueante) se muestra separado del **tipo de financiador** (Privado / Mutua / Aseguradora). Un privado o una mutua pendiente de autorización nunca aparece como confirmado.

Al pulsar un hueco, el administrativo ve disponibilidad, puede crear una reserva provisional o revisar casos e incidencias. Si el hueco está cerrado, no se puede ofertar ni reservar.

## 4.1. Semáforo de eficiencia operativa

El color se pinta **solo en la cabecera o borde del turno/quirófano**, nunca sobre las tarjetas de paciente. Cada nivel lleva color, etiqueta corta y tooltip «¿Por qué este color?».

| Nivel | Color | Cuándo |
| --- | --- | --- |
| Recomendado (Prioritario) | Verde / turquesa | Compactar un caso corto en un quirófano ya abierto; turno solo de Oftalmología (Q2 Oftalmología / Q1 Bian); turno abierto con minutos suficientes sin LIVO |
| Disponible | Azul grisáceo | Hueco válido sin prioridad ni penalización, también viernes tarde o turno casi vacío si el caso es > 120 min o privado, o si ya hay un procedimiento largo |
| Evitar (Revisar con Gestor) | Ámbar | Viernes tarde o turno casi vacío con caso ≤ 120 min de mutua/aseguradora; abrir un segundo/tercer quirófano solo para un caso corto; LIVO o prolongación |
| Bloqueado (No ofertar) | Gris oscuro | Cierre, límite de capacidad o más cirujanos simultáneos que quirófanos abiertos |

Puede haber **más de 3 cirujanos distintos en el mismo turno** si sus procedimientos se encadenan de forma secuencial. Lo imposible es que operen **a la vez** más cirujanos que quirófanos abiertos (Q1, Q2, Q3, o menos si el Gestor cerró alguna sala).

Al simular duración, financiador y especialidad, el semáforo se recalcula en tiempo real. El Gestor / Anestesia puede forzar Recomendado o Evitar con un motivo auditado, sin saltarse un cierre.

## 5. Control de capacidad

Gestor y Gestor Anestesista pueden, desde el cuadro de mandos Lite:

- **cerrar** un quirófano o un turno
- **limitar** los minutos ofertables

Motivos previstos: vacaciones, baja, falta de anestesista, falta de enfermería, falta de TCAE u otro motivo escrito.

Esos cierres y límites se reflejan de inmediato en el calendario del administrativo.

Si el Gestor o el Gestor Anestesista cierra o limita un quirófano/turno que **ya tiene casos asignados**, QxFlow genera **incidencias bloqueantes visibles**. No cancela ni recoloca pacientes de forma automática.

## 5.1. Corte de recepción y cierre operativo

- **Miércoles 13:00:** corte de recepción de la programación.
- **Jueves:** cierre operativo de revisión, llamadas y partes.

Cualquier cambio posterior exige:

- rol coordinador (Gestor o Gestor Anestesista)
- motivo obligatorio
- registro en auditoría
- revalidación de preoperatorio/financiación si procede

En la demo se puede simular el reloj con **Simular miércoles 13:00** y **Simular jueves cierre**.

## 6. Cierre semanal del jueves

El jueves se revisa la **semana siguiente**:

- preoperatorio en estado correcto
- financiación / autorización en estado correcto
- listado de llamadas para confirmar fecha y hora de llegada
- vista previa de correo **individual por cirujano**, solo con sus pacientes de esa semana e identificados por **iniciales**

Los correos de la demo son previsualizaciones locales. No se envían a buzones reales.

## 7. Trazabilidad

Cada alta, modificación, cierre de quirófano, limitación, liberación, cancelación, validación humana, envío de documento EKON y confirmación EKON deja un registro visible con:

- quién lo hizo (usuario y rol)
- fecha y hora
- valor anterior
- valor nuevo
- motivo

## 8. Contrato del documento puente QxFlow → IA de EKON

QxFlow puede generar el paquete tanto con un clic del administrativo como mediante un agente de IA. En ambos casos el documento es previsualizable y descargable en **JSON** y en **Markdown**.

### 8.1. Estados del puente por caso

`pendiente_documento` → `documento_enviado_ia_ekon` → `confirmado_ekon`

- `pendiente_documento`: aún no se ha generado/enviado el traspaso.
- `documento_enviado_ia_ekon`: el paquete se ha entregado a la IA de EKON. Sigue haciendo falta validación humana.
- `confirmado_ekon`: existe un acuse comprobable de la operación `CENSAR` (`creado` o `existente_verificado`). Solo entonces QxFlow marca el caso como **censado**.

Generar o enviar el documento **no** marca «censado».

### 8.2. Operaciones separadas

El puente no mezcla alta de paciente, modificación ni cita:

| Operación | Qué pide | Qué no hace |
| --- | --- | --- |
| `CENSAR` | Alta o verificación de paciente en EKON | No crea episodio ni cita. No inventa NHC. |
| `MODIFICAR` | Cambio sobre un paciente ya censado | No da de alta un paciente nuevo. |
| `CITAR` | Citación de preoperatorio o acto | No censa al paciente. |

QxFlow envía `nhc: null` e `inventNhc: false`. EKON es quien asigna o verifica el NHC real; la demo usa solo `HC-LITE-DEMO-…`.

### 8.3. Idempotencia y aprobador

Cada operación lleva:

- `batchId` (ID de lote)
- `caseId`
- `operation`
- `version`
- clave única `idempotencyKey = lote:caso:operación:versión`
- `approvedBy` (usuario aprobador)

Un reintento con la misma clave **nunca duplica el alta**.

### 8.4. Acuses verificables de EKON

Estados de vuelta: `creado`, `existente_verificado`, `duplicado_ambiguo`, `rechazado`, `pendiente`, `resultado_incierto`.

Ante `resultado_incierto` (o `duplicado_ambiguo`):

1. Se bloquea el reintento ciego.
2. El caso pasa a conciliación.
3. Solo tras conciliar (`existente_verificado` o `rechazado`) se puede continuar.
4. Nunca se marca «censado» solo por generar o enviar el documento.

### 8.5. Esquema JSON (`qxflow.ekon.handoff.v2`)

```json
{
  "schema": "qxflow.ekon.handoff.v2",
  "demo": true,
  "aviso": "DEMOSTRACIÓN · datos 100 % ficticios · sin pacientes reales · sin base de datos de producción",
  "batchId": "lote-demo-…",
  "generatedAt": "ISO-8601",
  "generatedBy": {
    "userId": "lite-admin-demo",
    "name": "Administrativo Demo Lite",
    "role": "gestion-citas",
    "channel": "humano"
  },
  "approvedBy": {
    "userId": "lite-admin-demo",
    "name": "Administrativo Demo Lite",
    "role": "gestion-citas"
  },
  "shadowMode": true,
  "humanValidationRequired": true,
  "hospitalSystem": "EKON",
  "operations": [
    {
      "caseId": "lite-seed-8",
      "demoCode": "HC-LITE-DEMO-008",
      "initials": "O.P.",
      "operation": "CENSAR",
      "version": 1,
      "idempotencyKey": "lote-demo-…:lite-seed-8:CENSAR:v1",
      "approver": { "userId": "lite-admin-demo", "name": "Administrativo Demo Lite", "role": "gestion-citas" },
      "nhc": null,
      "inventNhc": false,
      "humanValidationRequired": true
    },
    {
      "caseId": "lite-seed-8",
      "demoCode": "HC-LITE-DEMO-008",
      "initials": "O.P.",
      "operation": "CITAR",
      "version": 1,
      "idempotencyKey": "lote-demo-…:lite-seed-8:CITAR:v1",
      "resourceId": "Q3",
      "date": "YYYY-MM-DD",
      "shift": "afternoon",
      "startTime": "15:30",
      "durationMinutes": 70,
      "nhc": null,
      "inventNhc": false,
      "humanValidationRequired": true
    }
  ]
}
```

Campos deliberadamente omitidos en el puente: nombre completo, teléfono real, domicilio, NHC inventado y cualquier dato clínico no necesario para censar, modificar o citar.

### 8.6. Qué se pide a la IA de EKON

Para cada caso con financiación aprobada:

1. Ejecutar `CENSAR` sin inventar NHC.
2. Si procede, ejecutar `CITAR` como operación distinta.
3. Si el paciente ya estaba censado, usar `MODIFICAR`.
4. Devolver un acuse verificable para que QxFlow pueda pasar a `confirmado_ekon`.

La IA de EKON trabaja bajo validación humana. Un envío del documento no equivale a un censado terminado.

### 8.7. Resumen Markdown

Además del JSON, QxFlow genera un resumen en Markdown/texto con el mismo contenido, pensado para revisión por Gerencia, Desarrollo Informático o el administrativo antes del envío.

## 9. Escenarios adversos de la demo

En la pestaña **Escenarios adversos** hay tres botones ejecutables:

1. Dos administrativos compitiendo por el mismo hueco: bloqueo de concurrencia sin solapamiento.
2. Cierre por el gestor de un quirófano ya ocupado: incidencias bloqueantes sin borrado automático.
3. Respuesta `resultado_incierto` del puente EKON: reintento ciego bloqueado y paso a conciliación.

## 10. Qué no hace esta versión Lite

- No sustituye el QxFlow completo ni modifica la rama de copia de seguridad.
- No abre quirófanos reales ni escribe en EKON.
- No envía correos reales a pacientes ni a cirujanos.
- No incorpora pacientes reales en seeds, tests ni documentación.

## 11. Despliegue progresivo sugerido

1. Enseñar Lite con datos ficticios a Desarrollo Informático y Gerencia.
2. Validar el contrato del documento puente con el equipo de EKON.
3. Mantener IA en modo sombra (nivel 1) mientras el personal administrativo confirma cada alta.
4. Ampliar a nivel 2 cuando el acuse de EKON sea fiable y auditable.
5. Solo después valorar conexión con entornos de prueba hospitalarios, nunca contra producción sin un plan específico de seguridad y RGPD.
