import assert from "node:assert/strict";
import test from "node:test";
import { calculate, parseCommand, parseModelReply } from "./brain.js";

test("cumprimento e ajuda", () => {
  assert.equal(parseCommand("oi jarvis").action, "none");
  assert.match(parseCommand("ajuda").say, /clima/);
});

test("horas, clima e lanterna", () => {
  assert.equal(parseCommand("que horas são").action, "time");
  assert.equal(parseCommand("qual a data de hoje").action, "date");
  assert.equal(parseCommand("como está o clima").action, "weather");
  assert.equal(parseCommand("acender a lanterna").action, "flashlight");
  assert.equal(parseCommand("apagar lanterna").action, "flashlight_off");
});

test("ligação e mensagem preservam o texto", () => {
  const call = parseCommand("ligar para 11 98888-7777");
  assert.equal(call.action, "call");
  assert.match(call.args.number, /98888-7777/);

  const sms = parseCommand("mensagem para 119 dizendo preciso de ajuda");
  assert.equal(sms.action, "sms");
  assert.match(sms.args.number, /119/);
  assert.equal(sms.args.body, "preciso de ajuda");
  assert.equal(parseCommand("ligar para a mamãe").action, "none");
});

test("mapa, pesquisa e abertura", () => {
  const maps = parseCommand("como chegar em São Paulo");
  assert.equal(maps.action, "maps");
  assert.equal(maps.args.query, "São Paulo");
  assert.equal(parseCommand("pesquisar reator arc").args.query, "reator arc");
  assert.equal(parseCommand("abrir o youtube").args.target, "o youtube");
});

test("timer e conta", () => {
  assert.equal(parseCommand("timer de 5 minutos").args.seconds, 300);
  assert.equal(parseCommand("quanto é 2 mais 2 vezes 3").action, "calculate");
  assert.equal(calculate("2 mais 2 vezes 3"), 8);
  assert.equal(calculate("(2+3)*4"), 20);
  assert.throws(() => calculate("apagar sistema"));
});

test("resposta do modelo só aceita ação conhecida", () => {
  const parsed = parseModelReply('Claro {"say":"Abrindo.","action":"maps","args":{"query":"casa"}}');
  assert.equal(parsed.action, "maps");
  assert.equal(parsed.args.query, "casa");
  assert.equal(parseModelReply('{"say":"não","action":"format_disk","args":{}}').action, "none");
});
