import assert from 'node:assert/strict'
import { test } from 'node:test'
import { refusal } from '../src/device.ts'

test('a missing, busy or forbidden device is not mistaken for another', () => {
  const say = (name: string) => refusal('video', { name })
  assert.match(say('NotAllowedError'), /没有摄像头权限/)
  assert.match(say('NotFoundError'), /没有找到可用的摄像头/)
  assert.match(say('NotReadableError'), /占用/)
  assert.match(refusal('audio', new Error('x')), /麦克风打不开/)
  assert.match(refusal('audio', null), /麦克风打不开/)
})
