# Powerbank, vending, locker холболтын бэлтгэл

2026-11-20. Төхөөрөмж, үйлдвэрлэгчийн протокол хараахан ирээгүй үеийн суурь.

## Энэ өөрчлөлтөд бэлэн болсон зүйл

- Үйлдвэрлэгчээс хамаарахгүй `DeviceAdapter`: snapshot, execute, lookup.
- Тусдаа local HTTP simulator: powerbank гаргах/буцаах, vending бараа гаргах,
  locker хаалга нээх/хаах.
- Командын ID ба payload-ийн давхардлын хамгаалалт; хугацаа дууссан команд,
  байгууллагын зөрүү, хоосон slot, бараа солигдсон тохиолдлын шалгалт.
- Offline, гацаа, физик олголтын дараах хариу тасралтын scenario.
- Flutter дахь `DeviceQrTarget`: `mglstore://devices/{deviceId}` таних цэвэр parser,
  тусдаа тест. Одоогийн payment scanner UI-д хараахан залгаагүй.

Энэ нь production үйлчилгээ бүрэн бэлэн болсон гэсэн үг биш. Simulator нь
process-ийн санах ой ашиглана, restart хийхэд мэдээлэл арилна. Бодит төлбөр,
hardware, production database болон үндсэн API router-той холбоогүй.

## Асаах ба турших

`MglStoreWeb` төслийн root-оос:

```sh
pnpm exec tsx apps/api/src/scripts/devices/run-simulator.ts
```

`http://127.0.0.1:4310` дээр зөвхөн loopback интерфейст сонсоно.
`NODE_ENV=production` үед эхлэхгүй. Response бүр `X-MGL-Mode: SIMULATION` header-тай.
Өөрчлөлт хийх хүсэлт `X-MGL-Simulator: 1` header шаарддаг.

```sh
curl http://127.0.0.1:4310/devices

curl -X POST http://127.0.0.1:4310/commands \
  -H 'Content-Type: application/json' \
  -H 'X-MGL-Simulator: 1' \
  -d '{"id":"demo-1","organizationId":"demo-org","deviceId":"powerbank","slotId":"1","action":"DISPENSE","expectedItemId":"powerbank-item","expiresAt":"2099-01-01T00:00:00.000Z"}'

curl http://127.0.0.1:4310/commands/demo-1

curl -X POST http://127.0.0.1:4310/returns \
  -H 'Content-Type: application/json' \
  -H 'X-MGL-Simulator: 1' \
  -d '{"eventId":"return-1","deviceId":"powerbank","slotId":"2","assetId":"powerbank-item"}'
```

Ирээдүйн урт expiry нь зөвхөн жишээг ажиллуулахад зориулагдсан. Production
командын богино хүчинтэй хугацааг сервер тогтооно; клиент үнэ, expiry, байгууллагын
эрх болон төлбөр батлагдсан эсэхийг өөрөө шийдэхгүй.

| Endpoint                       | Утга                                                               |
| ------------------------------ | ------------------------------------------------------------------ |
| `GET /devices`                 | Demo төхөөрөмжүүд ба slot-ууд                                      |
| `GET /devices/:id`             | Online төлөв, сүүлийн ажиглалтын хугацаа                           |
| `POST /commands`               | Төхөөрөмжийн команд; төлбөрийн API биш                             |
| `GET /commands/:id`            | Өмнөх командын бодит үр дүнг тулгах                                |
| `POST /devices/:id/scenario`   | `{"scenario":"NORMAL"}`, `OFFLINE`, `JAMMED`, `RESPONSE_LOST`      |
| `POST /returns`                | `eventId`, `deviceId`, `slotId`, `assetId` бүхий powerbank буцаалт |
| `POST /devices/:id/close-door` | `{"slotId":"1"}`; locker хаах                                      |

Demo төхөөрөмжийн ID: `powerbank`, `vending`, `locker`; байгууллага: `demo-org`.
Эхний slot `1` дэх item ID нь `{deviceId}-item`. Slot `2` хоосон.
Vending 3 ширхэгтэй. Locker `OPEN_DOOR`, бусад нь `DISPENSE` action авна.

`RESPONSE_LOST` үед төхөөрөмж ажилласан ч execute хариу `UNKNOWN` байна.
Ижил ID, ижил payload-тай retry нь дахин гаргахгүй. Lookup бодит үр дүнг өгнө.
Ижил ID-г өөр payload-тай ашиглавал `409`; шинэ ID-г автоматаар үүсгэж
дахин олголт хийж болохгүй. Simulator-ийн lookup нь локал authoritative
journal-ийг шууд уншина; бодит provider ийм мэдээлэл өгөх эсэхийг шалгана.

`DOOR_OPENED` болон `DOOR_CLOSED` нь барааг авсан гэсэн баталгаа биш.
Simulator locker-ийн барааны үлдэгдлийг хаалга нээх/хаах үед бууруулахгүй.

## Production-д хийх үлдсэн ажил

| Хэсэг       | Шаардлагатай ажил                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Өгөгдөл     | Device/Slot/Asset, command journal, event inbox, reservation, rental/vend session; Prisma migration                             |
| Давхардал   | DB unique constraint, transaction lock, outbox, worker lease; олон API instance болон restart-ийн хамгаалалт                    |
| Төлбөр      | Серверийн invoice/check, merchant ба session холбоос, буцаалт, барьцааны тооцоо; demo үр дүнг төлбөр гэж хүлээж авахгүй         |
| Түрээс      | DISPENSED баталгаагаар эхлэх, asset ID бүхий буцаалтаар хаах; тарифын snapshot, дээд төлбөр, алдагдал, өөр станцад буцаах дүрэм |
| Vending     | Slot reservation, reservation дууссаны дараа төлөгдсөн хүсэлт, сенсорын олголт, нөхөн дүүргэлтийн нөөцийн хөдөлгөөн             |
| Event       | Provider authentication/signature, давтагдашгүй event ID/sequence, occurredAt/receivedAt, хоцорсон event ба session-ийн тулгалт |
| Recovery    | UNKNOWN төлөвт хөрөнгө ба slot-ыг хадгалж тулгах; шууд failed/refunded болгохгүй; operator шийдвэрийн audit                     |
| Flutter/Web | Mini app, map, QR scanner залгалт, үнэ/нөхцөл зөвшөөрөл, төлбөр, идэвхтэй түрээс, түүх, loading/error/empty төлөв               |
| Operator    | Байгууллага/салбарын эрх, төхөөрөмжийн эрүүл мэнд, гацаа, нөөц, refund дараалал, алсын командын бүртгэл                         |

Одоогийн Order нь хүргэлтийн мэдээлэл шаарддаг, PaymentAttempt нь Order-той
заавал холбоотой. Түрээсийг хүргэлтийн захиалгаар хүчээр дүрслэхээс өмнө
тусдаа device session-тэй төлбөр холбох загварыг шийднэ. Хэтэвчийн M оноог
мөнгөн барьцааны данс гэж ашиглахгүй.

## Үйлдвэрлэгчээс авах мэдээлэл

1. Загвар, firmware, Cloud API/SDK, sandbox credential, физик туршилтын төхөөрөмж.
2. Device, slot, powerbank serial ID тогтвортой эсэх; төхөөрөмж шилжүүлэх дүрэм.
3. Командын correlation/idempotency key, expiry, статус lookup боломж.
4. Олголтын sensor, буцаалтын ID, хаалга болон бараа авалтын event-ийн утга.
5. Offline үед буцаалт, event хадгалалт ба replay, цагийн зөрүү, event sequence.
6. API rate limit, heartbeat, authentication/signature, cloud тасалдлын журам.
7. Powerbank өөр станцад буцаах боломж ба эвдэрсэн/бага цэнэгтэй asset-ийн төлөв.

Cloud API байвал adapter-ийг түүнд холбоно. MQTT/TCP/serial шаардвал тусдаа
gateway хэрэгтэй эсэхийг протоколоос шийднэ. Төхөөрөмжийн credential аппд очихгүй.

## Баталгаажуулах командууд

```sh
pnpm exec tsx --test apps/api/src/services/devices/simulator.test.ts apps/api/src/scripts/devices/simulator-app.test.ts
pnpm --filter @mgl/api type-check
```

`mglstore/apps/mgl_store` дотроос:

```sh
flutter test --no-pub test/features/devices/domain/device_qr_target_test.dart
dart analyze lib/features/devices/domain/device_qr_target.dart test/features/devices/domain/device_qr_target_test.dart
```

Бодит төхөөрөмж ирсний дараа network тасралт, давхар команд, firmware restart,
хоцорсон буцаалт, нэг slot-д зэрэг захиалга, төлбөрийн хоцролт, refund үеийн
хоцорсон олголт, байгууллага хоорондын эрхийн туршилтыг hardware дээр давтана.
