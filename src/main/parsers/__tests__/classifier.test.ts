import { classifyEvent } from '../classifier';

describe('classifyEvent', () => {
  // Routine events
  it('classifies server start as routine', () => {
    expect(classifyEvent('info', 'Server started and connected successfully')).toBe('routine');
  });

  it('classifies tools/list as routine', () => {
    expect(classifyEvent('info', 'Message from client: {"method":"tools/list"}')).toBe('routine');
  });

  it('classifies initialize as routine', () => {
    expect(classifyEvent('info', 'Message from client: {"method":"initialize"}')).toBe('routine');
  });

  it('classifies notifications as routine', () => {
    expect(classifyEvent('info', 'Message from client: {"method":"notifications/initialized"}')).toBe('routine');
  });

  it('classifies Initializing server as routine', () => {
    expect(classifyEvent('info', 'Initializing server...')).toBe('routine');
  });

  it('classifies Shutting down as routine', () => {
    expect(classifyEvent('info', 'Shutting down server...')).toBe('routine');
  });

  // Error events
  it('classifies disconnect as error', () => {
    expect(classifyEvent('error', 'Server disconnected')).toBe('error');
  });

  it('classifies unexpected transport close as error', () => {
    expect(classifyEvent('info', 'Server transport closed unexpectedly')).toBe('error');
  });

  it('classifies any error-level message as at least error', () => {
    expect(classifyEvent('error', 'Some random error message')).toBe('error');
  });

  // Notable events
  it('classifies transport close (expected) as notable', () => {
    expect(classifyEvent('info', 'Server transport closed')).toBe('notable');
  });

  it('classifies client transport close as notable', () => {
    expect(classifyEvent('info', 'Client transport closed')).toBe('notable');
  });

  // Default
  it('classifies unknown info messages as routine', () => {
    expect(classifyEvent('info', 'Something happened')).toBe('routine');
  });
});
