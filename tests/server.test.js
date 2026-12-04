const request = require('supertest');
const app = require('../src/server');

describe('Servidor Mini Gateway', () => {

    test('Deve verificar se a API está funcionando', async () => {

            const response = await request(app).get('/');

                    expect(response.status).toBe(200);

                            expect(response.body).toEqual({
                                        mensagem: 'Mini Gateway de Pagamentos funcionando!',
                                                    status: 'online'
                                                            });

                                                                });

                                                                });